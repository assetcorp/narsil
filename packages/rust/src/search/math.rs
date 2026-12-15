use crate::ffi;

const IDF_HALF_DOCUMENT: f64 = 0.5;

pub(crate) fn log(value: f64) -> f64 {
    let mut result = f64::NAN;
    let batch = ffi::narsil_math_batch {
        first: &value,
        second: std::ptr::null(),
        results: &mut result,
        count: 1,
    };
    let status = unsafe { ffi::narsil_math_apply(ffi::NARSIL_MATH_LOG, &batch) };
    if status == ffi::NARSIL_OK {
        result
    } else {
        f64::NAN
    }
}

pub(crate) fn idf(document_frequency: f64, total_documents: f64) -> f64 {
    if total_documents == 0.0 {
        return 0.0;
    }
    log((total_documents - document_frequency + IDF_HALF_DOCUMENT)
        / (document_frequency + IDF_HALF_DOCUMENT)
        + 1.0)
}

pub(crate) fn bm25(
    term_frequency: f64,
    idf: f64,
    field_length: f64,
    average_length: f64,
    k1: f64,
    b: f64,
) -> f64 {
    if average_length == 0.0 {
        return 0.0;
    }
    let numerator = term_frequency * (k1 + 1.0);
    let denominator = term_frequency + k1 * (1.0 - b + (b * field_length) / average_length);
    if denominator == 0.0 {
        return 0.0;
    }
    idf * (numerator / denominator)
}
