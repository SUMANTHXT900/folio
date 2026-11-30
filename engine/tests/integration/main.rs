//! Consolidated integration suite for the Folio engine.
//!
//! One test crate (one executable) instead of 14 separate targets, so Cargo
//! compiles the shared `common` builders once and links once. Each operation
//! keeps its own submodule; behavior is unchanged.

mod audit_cancel_midrun;
mod audit_images_edge;
mod audit_metadata_edge;
mod audit_parse_caps;
mod common;
mod engine_lifecycle;
mod pdf_delete;
mod pdf_extract;
mod pdf_images_to_pdf;
mod pdf_inspect;
mod pdf_merge;
mod pdf_metadata;
mod pdf_reorder;
mod pdf_rotate;
mod pdf_split;
