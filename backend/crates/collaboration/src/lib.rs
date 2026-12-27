mod layout;
mod report;
mod text;

pub use layout::{layout, save_layout};
pub use report::{document_sources, from_markdown};
pub use text::{apply_text, document_assets, document_links, initial_text, remap_document};

use mind_domain::{Error, Result};
use yrs::{
    Doc, OffsetKind, Options, ReadTxn, StateVector, Transact, Update,
    updates::decoder::Decode,
};

pub const MAX_STATE: usize = 4 * 1024 * 1024;

fn open(state: &[u8]) -> Result<Doc> {
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });

    if !state.is_empty() {
        merge(&doc, state)?;
    }

    Ok(doc)
}

fn merge(doc: &Doc, bytes: &[u8]) -> Result<()> {
    if bytes.len() > MAX_STATE {
        return Err(Error::Invalid(
            "Document is too large",
        ));
    }

    let update =
        Update::decode_v1(bytes).map_err(|_| Error::Invalid("Invalid Yjs update"))?;

    doc.transact_mut()
        .apply_update(update)
        .map_err(|_| Error::Invalid("Invalid Yjs change"))
}

fn save(doc: &Doc) -> Result<Vec<u8>> {
    let state = doc
        .transact()
        .encode_state_as_update_v1(&StateVector::default());

    if state.len() > MAX_STATE {
        return Err(Error::Invalid(
            "Document is too large",
        ));
    }

    Ok(state)
}

#[test]
fn reads_a_browser_update() -> Result<()> {
    // Yjs 13.6 encodeStateAsUpdate after inserting into doc.getText("text").
    let update = [
        1, 1, 232, 216, 213, 209, 15, 0, 4, 1, 4, 116, 101, 120, 116, 13, 208, 145, 208,
        187, 208, 190, 208, 186, 32, 240, 159, 140, 142, 0,
    ];

    let (_, value) = apply_text("note", &[], &update)?;

    assert_eq!(value, "Блок 🌎");

    Ok(())
}
