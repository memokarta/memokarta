use std::{env, fs, path::PathBuf};

use protox::prost::Message;

fn main() -> anyhow::Result<()> {
    let root = PathBuf::from("../../../proto");
    let files = [
        "mind/v1/workspace.proto",
        "mind/v1/board.proto",
        "mind/v1/mcp.proto",
        "mind/v1/admin.proto",
    ];

    println!(
        "cargo:rerun-if-changed={}",
        root.display()
    );

    let schema = protox::compile(
        files.map(|file| root.join(file)),
        [root],
    )?;
    let descriptor = PathBuf::from(env::var("OUT_DIR")?).join("mind.bin");

    fs::write(
        &descriptor,
        schema.encode_to_vec(),
    )?;

    connectrpc_build::Config::new()
        .files(&files)
        .descriptor_set(descriptor)
        .emit_rerun_directives(false)
        .include_file("_connectrpc.rs")
        .compile()
}
