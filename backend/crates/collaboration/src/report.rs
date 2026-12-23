use std::collections::{BTreeSet, HashMap};

use markdown::{
    ParseOptions,
    mdast::{AlignKind, Node},
    to_mdast,
};
use mind_domain::{Error, Result, check_id};
use yrs::{
    Any, Text, Transact, TransactionMut, Xml, XmlElementPrelim, XmlElementRef, XmlFragment,
    XmlOut, XmlTextPrelim, XmlTextRef, any, types::Attrs,
};

use crate::{open, save, text::plain_text};

const UNSUPPORTED: Error = Error::Invalid("Unsupported Markdown element");

fn parse_options() -> ParseOptions {
    let mut options = ParseOptions::default();
    options.constructs.gfm_strikethrough = true;
    options.constructs.gfm_autolink_literal = true;
    options.constructs.gfm_table = true;
    options.constructs.gfm_task_list_item = true;
    options.constructs.gfm_footnote_definition = true;
    options.constructs.gfm_label_start_footnote = true;
    options
}

pub fn from_markdown(source: &str) -> Result<(Vec<u8>, String)> {
    if source.len() > 512_000 {
        return Err(Error::Invalid(
            "Document is too large",
        ));
    }

    let tree = to_mdast(source, &parse_options())
        .map_err(|_| Error::Invalid("Invalid Markdown"))?;
    let children = tree.children().ok_or(UNSUPPORTED)?;
    let references = children
        .iter()
        .filter_map(|node| match node {
            Node::Definition(def) => Some((
                def.identifier.as_str(),
                def.url.as_str(),
            )),
            _ => None,
        })
        .collect();
    let writer = Writer { references };
    let doc = open(&[])?;
    let root = doc.get_or_insert_xml_fragment("default");

    {
        let mut txn = doc.transact_mut();

        writer.blocks(&root, &mut txn, children, 0)?;

        if root.len(&txn) == 0 {
            root.push_back(
                &mut txn,
                XmlElementPrelim::empty("paragraph"),
            );
        }
    }

    Ok((save(&doc)?, plain_text(&doc)))
}

fn is_break_html(value: &str) -> bool {
    let trimmed = value.trim();

    trimmed.eq_ignore_ascii_case("<br>")
        || trimmed.eq_ignore_ascii_case("<br/>")
        || trimmed.eq_ignore_ascii_case("<br />")
}

fn is_html_comment(value: &str) -> bool {
    let trimmed = value.trim();

    trimmed.starts_with("<!--") && trimmed.ends_with("-->") && trimmed.len() >= 7
}

fn is_details_close(value: &str) -> bool {
    value.trim().eq_ignore_ascii_case("</details>")
}

struct DetailsOpen {
    open: bool,
    summary: String,
    inline_body: Option<String>,
    self_contained: bool,
}

fn parse_details_open(value: &str) -> Option<DetailsOpen> {
    let trimmed = value.trim();
    let lower = trimmed.to_ascii_lowercase();

    let (open, rest) = if let Some(rest) = lower.strip_prefix("<details>") {
        (
            false,
            &trimmed[trimmed.len() - rest.len()..],
        )
    } else if let Some(rest) = lower.strip_prefix("<details open>") {
        (
            true,
            &trimmed[trimmed.len() - rest.len()..],
        )
    } else if let Some(rest) = lower.strip_prefix("<details open=\"\">") {
        (
            true,
            &trimmed[trimmed.len() - rest.len()..],
        )
    } else {
        let rest = lower.strip_prefix("<details open=\"open\">")?;
        (
            true,
            &trimmed[trimmed.len() - rest.len()..],
        )
    };

    let mut rest = rest.trim();
    let mut self_contained = false;

    if rest
        .to_ascii_lowercase()
        .ends_with("</details>")
    {
        rest = rest[..rest.len() - "</details>".len()].trim();
        self_contained = true;
    }

    let mut summary = String::new();
    let rest_lower = rest.to_ascii_lowercase();

    if rest_lower.starts_with("<summary>") {
        let close = rest_lower.find("</summary>")?;
        let raw_summary = rest["<summary>".len()..close].trim();

        summary = raw_summary.to_string();
        rest = rest[close + "</summary>".len()..].trim();
    }

    let inline_body = if rest.is_empty() {
        None
    } else {
        Some(rest.to_string())
    };

    Some(DetailsOpen {
        open,
        summary,
        inline_body,
        self_contained,
    })
}

fn parse_inline_html_mark(value: &str) -> Option<(bool, &'static str)> {
    let trimmed = value.trim();

    if !trimmed.starts_with('<') || !trimmed.ends_with('>') {
        return None;
    }

    let inner = &trimmed[1..trimmed.len() - 1];
    let (closing, tag) = match inner.strip_prefix('/') {
        Some(rest) => (true, rest),
        None => (false, inner),
    };

    // Disallow attributes or whitespace inside safe inline HTML tags.
    if tag.is_empty() || !tag.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }

    let mark = match tag.to_ascii_lowercase().as_str() {
        "kbd" => "kbd",
        "sub" => "subscript",
        "sup" => "superscript",
        "mark" => "highlight",
        "u" => "underline",
        "b" | "strong" => "bold",
        "i" | "em" => "italic",
        "s" | "del" => "strike",
        "code" => "code",
        _ => return None,
    };

    Some((closing, mark))
}

fn has_matching_close(rest: &[Node], target: &'static str) -> bool {
    let mut depth = 1usize;

    for node in rest {
        if let Node::Html(html) = node
            && let Some((closing, mark)) = parse_inline_html_mark(&html.value)
            && mark == target
        {
            if closing {
                depth -= 1;
                if depth == 0 {
                    return true;
                }
            } else {
                depth += 1;
            }
        }
    }

    false
}

struct Writer<'a> {
    references: HashMap<&'a str, &'a str>,
}

impl Writer<'_> {
    fn blocks(
        &self,
        parent: &impl XmlFragment,
        txn: &mut TransactionMut,
        nodes: &[Node],
        depth: usize,
    ) -> Result<()> {
        let mut i = 0;

        while i < nodes.len() {
            if let Node::Html(html) = &nodes[i] {
                if is_html_comment(&html.value) {
                    i += 1;
                    continue;
                }

                if let Some(details) = parse_details_open(&html.value) {
                    if depth >= 32 {
                        return Err(Error::Invalid(
                            "Document nesting is too deep",
                        ));
                    }

                    let end = if details.self_contained {
                        Some(i)
                    } else {
                        let mut nest = 1usize;
                        let mut cursor = i + 1;

                        while cursor < nodes.len() {
                            if let Node::Html(next) = &nodes[cursor] {
                                if parse_details_open(&next.value)
                                    .is_some_and(|d| !d.self_contained)
                                {
                                    nest += 1;
                                } else if is_details_close(&next.value) {
                                    nest -= 1;
                                    if nest == 0 {
                                        break;
                                    }
                                }
                            }
                            cursor += 1;
                        }

                        (nest == 0).then_some(cursor)
                    };

                    if let Some(end) = end {
                        let block = parent.push_back(
                            txn,
                            XmlElementPrelim::empty("details"),
                        );

                        block.insert_attribute(txn, "open", details.open);
                        if !details.summary.is_empty() {
                            block.insert_attribute(
                                txn,
                                "summary",
                                details.summary.as_str(),
                            );
                        }

                        if let Some(body_md) = details.inline_body {
                            let parsed = to_mdast(&body_md, &parse_options())
                                .map_err(|_| Error::Invalid("Invalid Markdown"))?;

                            if let Some(children) = parsed.children() {
                                self.blocks(
                                    &block,
                                    txn,
                                    children,
                                    depth + 1,
                                )?;
                            }
                        }

                        if !details.self_contained && i + 1 < end {
                            self.blocks(
                                &block,
                                txn,
                                &nodes[i + 1..end],
                                depth + 1,
                            )?;
                        }

                        if block.len(txn) == 0 {
                            block.push_back(
                                txn,
                                XmlElementPrelim::empty("paragraph"),
                            );
                        }

                        i = end + 1;
                        continue;
                    }
                }
            }

            self.block(parent, txn, &nodes[i], depth)?;
            i += 1;
        }

        Ok(())
    }

    fn block(
        &self,
        parent: &impl XmlFragment,
        txn: &mut TransactionMut,
        node: &Node,
        depth: usize,
    ) -> Result<()> {
        if depth > 32 {
            return Err(Error::Invalid(
                "Document nesting is too deep",
            ));
        }

        match node {
            Node::Definition(_) => return Ok(()),
            Node::Html(html) if is_html_comment(&html.value) => return Ok(()),
            Node::Html(html) => {
                let literal = html.value.trim_end_matches(['\r', '\n']);

                if !literal.is_empty() {
                    let paragraph = parent.push_back(
                        txn,
                        XmlElementPrelim::empty("paragraph"),
                    );
                    paragraph.push_back(
                        txn,
                        XmlTextPrelim::new(literal),
                    );
                }

                return Ok(());
            }
            Node::List(list) if !list.ordered => {
                return self.unordered_list(
                    parent,
                    txn,
                    &list.children,
                    depth,
                );
            }
            Node::Table(table) => {
                return self.table(
                    parent,
                    txn,
                    &table.align,
                    &table.children,
                    depth,
                );
            }
            Node::FootnoteDefinition(def) => {
                let block = parent.push_back(
                    txn,
                    XmlElementPrelim::empty("footnoteDefinition"),
                );
                let label = def
                    .label
                    .as_deref()
                    .filter(|value| !value.is_empty())
                    .unwrap_or(def.identifier.as_str());

                block.insert_attribute(
                    txn,
                    "identifier",
                    def.identifier.as_str(),
                );
                block.insert_attribute(txn, "label", label);
                self.blocks(
                    &block,
                    txn,
                    &def.children,
                    depth + 1,
                )?;

                return Ok(());
            }
            _ => {}
        }

        let tag = match node {
            Node::Paragraph(_) => "paragraph",
            Node::Heading(_) => "heading",
            Node::Blockquote(_) => "blockquote",
            Node::List(_) => "orderedList",
            Node::ListItem(item) if item.checked.is_some() => "taskItem",
            Node::ListItem(_) => "listItem",
            Node::Code(_) => "codeBlock",
            Node::ThematicBreak(_) => "horizontalRule",
            _ => return Err(UNSUPPORTED),
        };
        let block = parent.push_back(
            txn,
            XmlElementPrelim::empty(tag),
        );

        match node {
            Node::Heading(heading) => {
                block.insert_attribute(
                    txn,
                    "level",
                    i32::from(heading.depth),
                );
            }
            Node::List(list) if list.ordered => {
                block.insert_attribute(
                    txn,
                    "start",
                    list.start.unwrap_or(1),
                );
            }
            Node::ListItem(item) => {
                if let Some(checked) = item.checked {
                    block.insert_attribute(txn, "checked", checked);
                }
            }
            Node::Code(code) => {
                if let Some(language) = &code.lang {
                    let attr = if language.eq_ignore_ascii_case("diff") {
                        match code
                            .meta
                            .as_deref()
                            .and_then(|meta| meta.split_whitespace().next())
                        {
                            Some(inner) => format!("diff {inner}"),
                            None => language.clone(),
                        }
                    } else {
                        language.clone()
                    };

                    block.insert_attribute(txn, "language", attr.as_str());
                }

                block.push_back(
                    txn,
                    XmlTextPrelim::new(code.value.as_str()),
                );
            }
            _ => {}
        }

        if let Some(children) = node.children() {
            if matches!(
                node,
                Node::Heading(_) | Node::Paragraph(_)
            ) {
                let mut run = None;
                let mut html_marks = Vec::new();

                self.inline(
                    &block,
                    txn,
                    children,
                    &mut run,
                    &Attrs::new(),
                    &mut html_marks,
                    depth,
                )?;

                if !html_marks.is_empty() {
                    return Err(UNSUPPORTED);
                }
            } else {
                self.blocks(
                    &block,
                    txn,
                    children,
                    depth + 1,
                )?;
            }
        }

        Ok(())
    }

    fn unordered_list(
        &self,
        parent: &impl XmlFragment,
        txn: &mut TransactionMut,
        items: &[Node],
        depth: usize,
    ) -> Result<()> {
        let mut current: Option<(bool, XmlElementRef)> = None;

        for child in items {
            let Node::ListItem(item) = child else {
                return Err(UNSUPPORTED);
            };
            let is_task = item.checked.is_some();

            let container = match &current {
                Some((kind, el)) if *kind == is_task => el.clone(),
                _ => {
                    let tag = if is_task { "taskList" } else { "bulletList" };
                    let el = parent.push_back(
                        txn,
                        XmlElementPrelim::empty(tag),
                    );
                    current = Some((is_task, el.clone()));
                    el
                }
            };

            self.block(
                &container,
                txn,
                child,
                depth + 1,
            )?;
        }

        Ok(())
    }

    fn table(
        &self,
        parent: &impl XmlFragment,
        txn: &mut TransactionMut,
        align: &[AlignKind],
        rows: &[Node],
        depth: usize,
    ) -> Result<()> {
        if rows.is_empty() {
            return Ok(());
        }

        let table = parent.push_back(
            txn,
            XmlElementPrelim::empty("table"),
        );

        for (row_index, row_node) in rows.iter().enumerate() {
            let Node::TableRow(row) = row_node else {
                return Err(UNSUPPORTED);
            };
            let tr = table.push_back(
                txn,
                XmlElementPrelim::empty("tableRow"),
            );
            let cell_tag = if row_index == 0 {
                "tableHeader"
            } else {
                "tableCell"
            };

            for (col_index, cell_node) in row.children.iter().enumerate() {
                let Node::TableCell(cell) = cell_node else {
                    return Err(UNSUPPORTED);
                };
                let td = tr.push_back(
                    txn,
                    XmlElementPrelim::empty(cell_tag),
                );

                if let Some(kind) = align.get(col_index) {
                    let alignment = match kind {
                        AlignKind::Left => Some("left"),
                        AlignKind::Center => Some("center"),
                        AlignKind::Right => Some("right"),
                        AlignKind::None => None,
                    };

                    if let Some(value) = alignment {
                        td.insert_attribute(txn, "align", value);
                    }
                }

                let paragraph = td.push_back(
                    txn,
                    XmlElementPrelim::empty("paragraph"),
                );
                let mut run = None;
                let mut html_marks = Vec::new();

                self.inline(
                    &paragraph,
                    txn,
                    &cell.children,
                    &mut run,
                    &Attrs::new(),
                    &mut html_marks,
                    depth + 1,
                )?;

                if !html_marks.is_empty() {
                    return Err(UNSUPPORTED);
                }
            }
        }

        Ok(())
    }

    fn image(
        &self,
        block: &XmlElementRef,
        txn: &mut TransactionMut,
        url: &str,
        alt: &str,
        title: Option<&str>,
    ) -> Result<()> {
        let (attr, id) = if let Some(id) = url.strip_prefix("mind://asset/") {
            check_id(id)?;
            ("assetId", id)
        } else if let Some(id) = url.strip_prefix("mind://item/") {
            check_id(id)?;
            ("itemId", id)
        } else {
            return Err(Error::Invalid(
                "Use mind://asset/<id> or mind://item/<id> for document images",
            ));
        };

        let img = block.push_back(
            txn,
            XmlElementPrelim::empty("documentImage"),
        );

        img.insert_attribute(txn, attr, id);

        if !alt.is_empty() {
            img.insert_attribute(txn, "alt", alt);
        }

        if let Some(title) = title.filter(|value| !value.is_empty()) {
            img.insert_attribute(txn, "title", title);
        }

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn inline(
        &self,
        block: &XmlElementRef,
        txn: &mut TransactionMut,
        children: &[Node],
        run: &mut Option<XmlTextRef>,
        marks: &Attrs,
        html_marks: &mut Vec<&'static str>,
        depth: usize,
    ) -> Result<()> {
        if depth > 32 {
            return Err(Error::Invalid(
                "Document nesting is too deep",
            ));
        }

        for (index, node) in children.iter().enumerate() {
            let mut active = marks.clone();

            for &mark in html_marks.iter() {
                active.insert(mark.into(), any!({}));
            }

            match node {
                Node::Text(_) => {}
                Node::InlineCode(_) => {
                    active.insert("code".into(), any!({}));
                }
                Node::Strong(_) => {
                    active.insert("bold".into(), any!({}));
                }
                Node::Emphasis(_) => {
                    active.insert("italic".into(), any!({}));
                }
                Node::Delete(_) => {
                    active.insert("strike".into(), any!({}));
                }
                Node::Break(_) => {
                    block.push_back(
                        txn,
                        XmlElementPrelim::empty("hardBreak"),
                    );
                    *run = None;

                    continue;
                }
                Node::Html(html) => {
                    if is_html_comment(&html.value) {
                        continue;
                    }

                    if is_break_html(&html.value) {
                        block.push_back(
                            txn,
                            XmlElementPrelim::empty("hardBreak"),
                        );
                        *run = None;
                        continue;
                    }

                    if let Some((closing, mark)) = parse_inline_html_mark(&html.value) {
                        if closing {
                            if html_marks.last() == Some(&mark) {
                                html_marks.pop();
                                continue;
                            }
                        } else if html_marks.len() < 16
                            && has_matching_close(&children[index + 1..], mark)
                        {
                            html_marks.push(mark);
                            continue;
                        }
                    }

                    let text = run.get_or_insert_with(|| {
                        block.push_back(txn, XmlTextPrelim::new(""))
                    });

                    text.insert_with_attributes(
                        txn,
                        text.len(txn),
                        &html.value,
                        active,
                    );

                    continue;
                }
                Node::Image(img) => {
                    self.image(
                        block,
                        txn,
                        img.url.as_str(),
                        img.alt.as_str(),
                        img.title.as_deref(),
                    )?;
                    *run = None;

                    continue;
                }
                Node::ImageReference(img) => {
                    let href = *self
                        .references
                        .get(img.identifier.as_str())
                        .ok_or(Error::Invalid(
                            "Unknown image reference",
                        ))?;

                    self.image(
                        block,
                        txn,
                        href,
                        img.alt.as_str(),
                        None,
                    )?;
                    *run = None;

                    continue;
                }
                Node::FootnoteReference(reference) => {
                    let el = block.push_back(
                        txn,
                        XmlElementPrelim::empty("footnoteReference"),
                    );
                    let label = reference
                        .label
                        .as_deref()
                        .filter(|value| !value.is_empty())
                        .unwrap_or(reference.identifier.as_str());

                    el.insert_attribute(
                        txn,
                        "identifier",
                        reference.identifier.as_str(),
                    );
                    el.insert_attribute(txn, "label", label);
                    *run = None;

                    continue;
                }
                Node::Link(_) | Node::LinkReference(_) => {
                    let href = match node {
                        Node::Link(link) => link.url.as_str(),
                        Node::LinkReference(link) => *self
                            .references
                            .get(link.identifier.as_str())
                            .ok_or(Error::Invalid(
                                "Unknown link reference",
                            ))?,
                        _ => unreachable!(),
                    };

                    if let Some(id) = href.strip_prefix("mind://item/") {
                        check_id(id)?;

                        let reference = block.push_back(
                            txn,
                            XmlElementPrelim::empty("cardReference"),
                        );

                        reference.insert_attribute(txn, "itemId", id);
                        *run = None;

                        continue;
                    }

                    let url = url::Url::parse(href)
                        .map_err(|_| Error::Invalid("Invalid citation URL"))?;

                    if !matches!(url.scheme(), "http" | "https")
                        || !url.has_host()
                        || href.len() > 4096
                    {
                        return Err(Error::Invalid(
                            "Use web links or mind://item/<id>",
                        ));
                    }

                    active.insert(
                        "link".into(),
                        any!({
                            "href": href,
                            "target": "_blank",
                            "rel": "noopener noreferrer nofollow",
                        }),
                    );
                }
                _ => return Err(UNSUPPORTED),
            }

            if let Some(nested) = node.children() {
                self.inline(
                    block,
                    txn,
                    nested,
                    run,
                    &active,
                    html_marks,
                    depth + 1,
                )?;
            } else {
                let text =
                    run.get_or_insert_with(|| block.push_back(txn, XmlTextPrelim::new("")));

                text.insert_with_attributes(
                    txn,
                    text.len(txn),
                    &node.to_string(),
                    active,
                );
            }
        }

        Ok(())
    }
}

// Read only visible text marks. Raw collaborative state may contain deleted
// text and references whose targets the reader cannot access.
pub fn document_sources(state: &[u8]) -> Result<BTreeSet<String>> {
    let doc = open(state)?;
    let root = doc.get_or_insert_xml_fragment("default");
    let txn = doc.transact();
    let mut urls = BTreeSet::new();

    for node in root.successors(&txn) {
        let XmlOut::Text(text) = node else { continue };

        for part in text.diff(&txn, |_| ()) {
            if let Some(Any::Map(link)) = part
                .attributes
                .as_ref()
                .and_then(|attrs| attrs.get("link"))
                && let Some(Any::String(href)) = link.get("href")
                && let Ok(url) = url::Url::parse(href)
                && matches!(url.scheme(), "http" | "https")
            {
                urls.insert(href.to_string());
            }
        }
    }

    Ok(urls)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{document_assets, document_links};

    #[test]
    fn imports_editor_nodes_and_distinguishes_citations_from_references() -> Result<()> {
        let id = mind_domain::id();
        let body = format!(
            "# Результат\n\n> **Source** [one](https://example.org/a) and [two][two]  \nNext line\n\n- [Card](mind://item/{id})\n\n[two]: https://example.org/b",
        );
        let (state, text) = from_markdown(&body)?;

        assert_eq!(
            text,
            "Результат\nSource one and two\nNext line\n"
        );
        assert_eq!(
            document_links(&state)?,
            BTreeSet::from([id])
        );
        assert_eq!(
            document_sources(&state)?,
            BTreeSet::from([
                "https://example.org/a".into(),
                "https://example.org/b".into(),
            ])
        );

        Ok(())
    }

    #[test]
    fn preserves_diff_language_in_fenced_code_blocks() -> Result<()> {
        let (state, text) = from_markdown("```diff ts\n-const a = 1\n+const a = 2\n```")?;
        let doc = open(&state)?;
        let root = doc.get_or_insert_xml_fragment("default");
        let txn = doc.transact();
        let Some(XmlOut::Element(block)) = root.get(&txn, 0) else {
            panic!("expected codeBlock element");
        };

        assert_eq!(
            block.tag().as_ref(),
            "codeBlock"
        );
        assert_eq!(
            block.get_attribute(&txn, "language"),
            Some(yrs::Out::Any(Any::String(
                "diff ts".into()
            )))
        );
        assert_eq!(
            text,
            "-const a = 1\n+const a = 2"
        );

        Ok(())
    }

    #[test]
    fn imports_gfm_tables_task_lists_footnotes_and_asset_images() -> Result<()> {
        let asset_id = mind_domain::id();
        let card_id = mind_domain::id();
        let body = format!(
            concat!(
                "| Feature | Status |\n",
                "| :--- | ---: |\n",
                "| Tables | **Ready** |\n\n",
                "- [x] Done task\n",
                "- [ ] Open task\n\n",
                "See note[^1] and diagram:<br/>\n",
                "![Architecture](mind://asset/{asset_id})\n",
                "![Snapshot](mind://item/{card_id})\n\n",
                "[^1]: Footnote body with [ref](https://example.org/fn).\n",
            ),
            asset_id = asset_id,
            card_id = card_id,
        );
        let (state, text) = from_markdown(&body)?;

        assert!(text.contains("Feature"));
        assert!(text.contains("Ready"));
        assert!(text.contains("Done task"));
        assert!(text.contains("Open task"));
        assert!(text.contains("Footnote body"));
        assert_eq!(
            document_assets(&state)?,
            BTreeSet::from([asset_id])
        );
        assert_eq!(
            document_links(&state)?,
            BTreeSet::from([card_id])
        );
        assert_eq!(
            document_sources(&state)?,
            BTreeSet::from(["https://example.org/fn".into()])
        );

        let doc = open(&state)?;
        let root = doc.get_or_insert_xml_fragment("default");
        let txn = doc.transact();
        let tags: Vec<String> = (0..root.len(&txn))
            .filter_map(|i| match root.get(&txn, i) {
                Some(XmlOut::Element(el)) => Some(el.tag().to_string()),
                _ => None,
            })
            .collect();

        assert_eq!(
            tags,
            vec!["table", "taskList", "paragraph", "footnoteDefinition"]
        );

        Ok(())
    }

    #[test]
    fn imports_safe_gfm_html_marks_comments_and_details() -> Result<()> {
        let body = concat!(
            "<!-- internal comment -->\n\n",
            "Press <kbd>⌘K</kbd> for H<sub>2</sub>O, 2<sup>8</sup>, <mark>key</mark>, and <u>note</u>.\n\n",
            "<details>\n",
            "<summary>Expanded details</summary>\n\n",
            "Hidden paragraph with **bold**.\n\n",
            "</details>\n",
        );
        let (state, text) = from_markdown(body)?;

        assert!(text.contains("Press ⌘K for H2O, 28, key, and note."));
        assert!(text.contains("Hidden paragraph with bold."));
        assert!(!text.contains("internal comment"));

        let doc = open(&state)?;
        let root = doc.get_or_insert_xml_fragment("default");
        let txn = doc.transact();
        let Some(XmlOut::Element(details)) = root.get(&txn, 1) else {
            panic!("expected details element");
        };

        assert_eq!(
            details.tag().as_ref(),
            "details"
        );
        assert_eq!(
            details.get_attribute(&txn, "summary"),
            Some(yrs::Out::Any(Any::String(
                "Expanded details".into()
            )))
        );

        Ok(())
    }

    #[test]
    fn renders_unrecognized_html_as_literal_plain_text() -> Result<()> {
        for value in [
            "<iframe src='https://example.org' />",
            "<script>alert(1)</script>",
            "<style>body{display:none}</style>",
            "<svg onload='alert(1)'></svg>",
            "Click <kbd onclick='alert(1)'>x</kbd>",
            "Unclosed <kbd>tag",
            "<details><summary>Unclosed</summary>\n\nBody",
        ] {
            let (state, text) = from_markdown(value)?;
            let doc = open(&state)?;
            let root = doc.get_or_insert_xml_fragment("default");
            let txn = doc.transact();

            for i in 0..root.len(&txn) {
                let Some(XmlOut::Element(el)) = root.get(&txn, i) else {
                    panic!("expected element");
                };
                assert_eq!(el.tag().as_ref(), "paragraph");
            }

            assert!(
                text.contains('<'),
                "literal tag missing in: {text}"
            );
        }

        Ok(())
    }

    #[test]
    fn rejects_unsafe_or_unrepresentable_markup() {
        for value in [
            "[local](file:///tmp/file)",
            "[bad](mind://item/missing)",
            "![image](https://example.org/image)",
            "![bad](mind://asset/not-a-uuid)",
        ] {
            assert!(
                from_markdown(value).is_err(),
                "should reject: {value}"
            );
        }
    }
}
