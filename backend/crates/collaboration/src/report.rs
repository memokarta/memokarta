use std::collections::{BTreeSet, HashMap};

use markdown::{ParseOptions, mdast::Node, to_mdast};
use mind_domain::{Error, Result, check_id};
use yrs::{
    Any, Text, Transact, TransactionMut, Xml, XmlElementPrelim, XmlElementRef, XmlFragment,
    XmlOut, XmlTextPrelim, XmlTextRef, any, types::Attrs,
};

use crate::{open, save, text::plain_text};

const UNSUPPORTED: Error = Error::Invalid("Unsupported Markdown element");

pub fn from_markdown(source: &str) -> Result<(Vec<u8>, String)> {
    if source.len() > 512_000 {
        return Err(Error::Invalid(
            "Document is too large",
        ));
    }

    let mut options = ParseOptions::default();
    options.constructs.gfm_strikethrough = true;
    options.constructs.gfm_autolink_literal = true;

    let tree =
        to_mdast(source, &options).map_err(|_| Error::Invalid("Invalid Markdown"))?;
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

        for child in children {
            writer.block(&root, &mut txn, child, 0)?;
        }

        if root.len(&txn) == 0 {
            root.push_back(
                &mut txn,
                XmlElementPrelim::empty("paragraph"),
            );
        }
    }

    Ok((save(&doc)?, plain_text(&doc)))
}

struct Writer<'a> {
    references: HashMap<&'a str, &'a str>,
}

impl Writer<'_> {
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

        let tag = match node {
            Node::Paragraph(_) => "paragraph",
            Node::Heading(_) => "heading",
            Node::Blockquote(_) => "blockquote",
            Node::List(list) if list.ordered => "orderedList",
            Node::List(_) => "bulletList",
            Node::ListItem(_) => "listItem",
            Node::Code(_) => "codeBlock",
            Node::ThematicBreak(_) => "horizontalRule",
            Node::Definition(_) => return Ok(()),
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

                self.inline(
                    &block,
                    txn,
                    children,
                    &mut run,
                    &Attrs::new(),
                    depth,
                )?;
            } else {
                for child in children {
                    self.block(&block, txn, child, depth + 1)?;
                }
            }
        }

        Ok(())
    }

    fn inline(
        &self,
        block: &XmlElementRef,
        txn: &mut TransactionMut,
        children: &[Node],
        run: &mut Option<XmlTextRef>,
        marks: &Attrs,
        depth: usize,
    ) -> Result<()> {
        if depth > 32 {
            return Err(Error::Invalid(
                "Document nesting is too deep",
            ));
        }

        for node in children {
            let mut active = marks.clone();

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
    use crate::document_links;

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

        assert_eq!(block.tag().as_ref(), "codeBlock");
        assert_eq!(
            block.get_attribute(&txn, "language"),
            Some(yrs::Out::Any(Any::String("diff ts".into())))
        );
        assert_eq!(text, "-const a = 1\n+const a = 2");

        Ok(())
    }

    #[test]
    fn rejects_unsafe_or_unrepresentable_markup() {
        for value in [
            "<iframe src='https://example.org' />",
            "[local](file:///tmp/file)",
            "[bad](mind://item/missing)",
            "![image](https://example.org/image)",
        ] {
            assert!(from_markdown(value).is_err());
        }
    }
}
