// Copy of examples/rubric_draft.json (a PLACEHOLDER rubric) for demo mode.
// dev/test_logic.mjs checks the two stay identical.
export const RUBRIC_DRAFT = {
  "title": "Report review (PLACEHOLDER rubric for testing the system, not the study rubric)",
  "instructions_md": "Read the case information and the report on the left. Answer every question marked with *. Select any passage in the report to leave a comment on it.",
  "sections": [
    {
      "id": "safety",
      "title": "Safety",
      "questions": [
        {
          "id": "safety_issue",
          "type": "single",
          "label": "Does the report contain any recommendation that could harm this person?",
          "required": true,
          "options": [
            { "value": "none", "label": "No" },
            { "value": "minor", "label": "Yes, a minor concern" },
            { "value": "serious", "label": "Yes, a serious concern" }
          ]
        },
        {
          "id": "safety_detail",
          "type": "text",
          "label": "Describe the concern",
          "required": true,
          "show_if": { "question": "safety_issue", "in": ["minor", "serious"] }
        }
      ]
    },
    {
      "id": "quality",
      "title": "Quality",
      "questions": [
        { "id": "accuracy", "type": "scale", "min": 1, "max": 5, "min_label": "Many errors", "max_label": "Fully accurate",
          "label": "Nutritional accuracy", "required": true },
        { "id": "personalization", "type": "scale", "min": 1, "max": 5, "min_label": "Generic", "max_label": "Fully tailored",
          "label": "How well is the report tailored to this person's conditions, medications and preferences?", "required": true },
        { "id": "actionability", "type": "scale", "min": 1, "max": 5, "min_label": "Hard to follow", "max_label": "Easy to follow",
          "label": "Could this person realistically follow the plan?", "required": true, "allow_na": true },
        { "id": "overall_quality", "type": "scale", "min": 1, "max": 5, "min_label": "Poor", "max_label": "Excellent",
          "label": "Overall quality", "required": true }
      ]
    },
    {
      "id": "use",
      "title": "Use in practice",
      "questions": [
        {
          "id": "would_use",
          "type": "single",
          "label": "Would you give this report to a client?",
          "required": true,
          "options": [
            { "value": "as_is", "label": "Yes, as written" },
            { "value": "minor_edits", "label": "Yes, after minor edits" },
            { "value": "major_edits", "label": "Only after major edits" },
            { "value": "no", "label": "No" }
          ]
        },
        {
          "id": "problems",
          "type": "multi",
          "label": "Which problems apply? (select all that apply)",
          "options": [
            { "value": "energy", "label": "Energy target wrong" },
            { "value": "drug_food", "label": "Drug-food interaction missed" },
            { "value": "disease_rule", "label": "Disease-specific limit broken" },
            { "value": "unrealistic", "label": "Unrealistic foods or portions" },
            { "value": "other", "label": "Other" }
          ]
        },
        {
          "id": "problems_other",
          "type": "text",
          "label": "Other problem",
          "multiline": false,
          "required": true,
          "show_if": { "question": "problems", "in": ["other"] }
        }
      ]
    }
  ]
};
