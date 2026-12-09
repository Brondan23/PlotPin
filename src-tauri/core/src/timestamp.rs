//! One RFC 3339 rendering for every persisted timestamp.

use time::{format_description::well_known::Rfc3339, OffsetDateTime};

/// Render an instant as RFC 3339 UTC, falling back to the platform display form only
/// when the calendar value cannot be represented.
pub(crate) fn rfc3339(instant: OffsetDateTime) -> String {
    instant
        .format(&Rfc3339)
        .unwrap_or_else(|_| instant.to_string())
}
