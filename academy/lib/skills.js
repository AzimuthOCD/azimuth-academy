// Rehearsal skills (spec: "Skills tracked") and which module's rehearsal
// practices which one. Rehearsals start in week 3 and "focus on that week's
// skill", so each module from 3 on has one.
//
// The mapping is a teaching decision and belongs to Lukas. It drives which
// rubric and vignettes get drafted for a module and which rehearsal an intern
// is offered there. Nothing else depends on it.

export const REHEARSAL_SKILLS = [
  "psychoeducation", "symptom_mapping", "hierarchy_building", "running_exposure",
  "declining_reassurance", "handling_refusal", "family_accommodation", "relapse_prevention",
];

export const SKILL_LABELS = {
  psychoeducation: "Psychoeducation",
  symptom_mapping: "Y-BOCS style symptom mapping",
  hierarchy_building: "Hierarchy building",
  running_exposure: "Running an exposure",
  declining_reassurance: "Declining reassurance therapeutically",
  handling_refusal: "Handling refusal",
  family_accommodation: "Family accommodation",
  relapse_prevention: "Relapse prevention",
};

// What a good intern does in each, for the rubric drafter and the client's
// sense of what scene it is in.
export const SKILL_GUIDE = {
  psychoeducation: "Explaining OCD and ERP to a new client: the obsession and compulsion cycle, how rituals and avoidance keep the fear going, and that ERP works by learning the feared outcome doesn't follow and that uncertainty and distress can be tolerated. Checking the client's understanding in their own words.",
  symptom_mapping: "Mapping symptoms in the style of the Y-BOCS: obsessions, overt and covert compulsions, avoidance, time spent, interference, distress, resistance and control, and insight. Asking specific, normalizing questions and summarizing back.",
  hierarchy_building: "Building the fear and avoidance hierarchy with the client: eliciting feared situations and outcomes, avoidance and safety behaviors, getting ratings, and grouping items, while treating the hierarchy as a guide rather than a rigid ladder.",
  running_exposure: "Running an exposure in session: setting it up with the client's prediction, getting them in contact with the feared stimulus, blocking rituals and safety behaviors, staying with the uncertainty, and debriefing on what they learned.",
  declining_reassurance: "Declining reassurance therapeutically: noticing reassurance seeking in all its forms, not answering it, explaining why with warmth, and turning the moment back toward practicing uncertainty.",
  handling_refusal: "Handling refusal of an exposure: validating, getting curious about the fear behind it, revisiting the rationale and the client's goals, and negotiating a step that still tests the feared outcome, without forcing it or dropping it.",
  family_accommodation: "Working with a parent or partner who accommodates: identifying accommodation, explaining how it keeps the fear going, and planning specific, kind ways to reduce it, with the client's involvement.",
  relapse_prevention: "Relapse prevention near the end of treatment: reviewing what the client learned, spotting early signs of slipping back, planning continued self-directed exposure, and framing lapses as chances to practice rather than failures.",
};

// Module number to the skill its rehearsal practices.
export const SKILL_BY_MODULE = {
  3: "symptom_mapping",
  4: "hierarchy_building",
  5: "running_exposure",
  6: "declining_reassurance",
  7: "psychoeducation",
  8: "family_accommodation",
  9: "handling_refusal",
  10: "relapse_prevention",
};
