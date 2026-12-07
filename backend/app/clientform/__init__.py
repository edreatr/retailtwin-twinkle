"""The Retail Twin client form (round 11): read a filled form field by field (no AI, no OCR) and serve the blank form.

The contract is `fixtures/round11/client_form_fields.json` (field names, labels, kinds, options) with the fillable PDF
`B0_client_form_blank.pdf`; the Word copy is generated from the same contract (`docx.py`)."""
from .reader import BLANK_PDF, read_form
from .docx import blank_docx

__all__ = ["BLANK_PDF", "blank_docx", "read_form"]
