use mind_domain::{Error, Result};
use yrs::{
    Any, Doc, GetString, Out, Text, Transact, XmlElementPrelim, XmlFragment, XmlOut,
    XmlTextPrelim,
};

use crate::{merge, open, save};

pub fn initial_text(kind: &str, value: &str) -> Result<Vec<u8>> {
    let doc = open(&[])?;

    if kind == "document" {
        let root = doc.get_or_insert_xml_fragment("default");
        let mut txn = doc.transact_mut();

        for line in value.split('\n') {
            let paragraph = root.push_back(
                &mut txn,
                XmlElementPrelim::empty("paragraph"),
            );

            if !line.is_empty() {
                paragraph.push_back(
                    &mut txn,
                    XmlTextPrelim::new(line),
                );
            }
        }
    } else if !value.is_empty() {
        let text = doc.get_or_insert_text("text");
        text.push(&mut doc.transact_mut(), value);
    }

    save(&doc)
}

fn plain_text(doc: &Doc) -> String {
    let root = doc.get_or_insert_xml_fragment("default");
    let txn = doc.transact();
    let mut result = String::new();

    for node in root.successors(&txn) {
        match node {
            XmlOut::Element(element) => {
                if matches!(
                    element.tag().as_ref(),
                    "paragraph" | "heading" | "codeBlock"
                ) && !result.is_empty()
                {
                    result.push('\n');
                }
            }
            XmlOut::Text(text) => {
                for part in text.diff(&txn, |_| ()) {
                    if let Out::Any(Any::String(value)) = part.insert {
                        result.push_str(&value);
                    }
                }
            }
            _ => {}
        }
    }

    result
}

pub fn apply_text(kind: &str, state: &[u8], update: &[u8]) -> Result<(Vec<u8>, String)> {
    if !matches!(
        kind,
        "note" | "text" | "document" | "checklist" | "record"
    ) {
        return Err(Error::Invalid(
            "This item does not accept text updates",
        ));
    }

    let doc = open(state)?;

    merge(&doc, update)?;

    let value = if kind == "document" {
        plain_text(&doc)
    } else {
        doc.get_or_insert_text("text")
            .get_string(&doc.transact())
    };

    Ok((save(&doc)?, value))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MAX_STATE;

    #[test]
    fn concurrent_text_edits_converge_and_retries_are_idempotent() -> Result<()> {
        let state = initial_text("note", "🌿")?;

        fn edit(state: &[u8], value: &str) -> Result<Vec<u8>> {
            let doc = open(state)?;
            let text = doc.get_or_insert_text("text");

            text.push(&mut doc.transact_mut(), value);

            save(&doc)
        }

        let left = edit(&state, "one")?;
        let right = edit(&state, "два")?;
        let (merged, text) = apply_text("note", &left, &right)?;
        let (_, reversed) = apply_text("note", &right, &left)?;
        let (_, retried) = apply_text("note", &merged, &right)?;

        assert_eq!(text, reversed);
        assert_eq!(text, retried);
        assert!(text.contains("два") && text.contains("one") && text.starts_with("🌿"));

        Ok(())
    }

    #[test]
    fn tiptap_round_trip() -> Result<()> {
        let text = "Ideas\nГлава 2";
        let state = initial_text("document", text)?;

        assert_eq!(
            plain_text(&open(&state)?),
            text
        );
        assert!(apply_text("board", &state, &state).is_err());
        assert!(apply_text("note", &[], &[255]).is_err());
        assert!(
            apply_text(
                "note",
                &[],
                &vec![0; MAX_STATE + 1]
            )
            .is_err()
        );

        Ok(())
    }
}
