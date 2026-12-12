"use client";

import { useId } from "react";
import SyntheticNotice from "./SyntheticNotice.js";

// THE ONLY PLACE A FREE-TEXT FIELD IS RENDERED. Every textarea and every
// plain text input in the app goes through this component so the synthetic
// case notice is always under it. scripts/freetext-test.mjs fails the build if
// a <textarea> or a text <input> appears anywhere else, unless it carries
// data-phi-exempt with a reason (for example an admin typing a staff member's
// name, which is not case content).
//
// The notice is the visible half of the PHI rule. The server-side screen in
// lib/phi-screen.js is the half that enforces it; this component does not
// replace that check.
export default function FreeText({ label, multiline = true, value, onChange, name, required, rows = 5, maxLength = 4000 }) {
  const id = useId();
  const noteId = `${id}-phi`;
  const common = {
    id,
    name,
    value,
    required,
    maxLength,
    onChange: (e) => onChange?.(e.target.value),
    "aria-describedby": noteId,
    autoComplete: "off",
    spellCheck: true,
  };
  return (
    <div className="field">
      {label && <label htmlFor={id}>{label}</label>}
      {multiline ? <textarea rows={rows} {...common} /> : <input type="text" {...common} />}
      <SyntheticNotice id={noteId} />
    </div>
  );
}
