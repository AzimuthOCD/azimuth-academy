import { PHI_NOTICE } from "../../lib/copy.js";

// HARD RULE 1, visible half. The text comes from lib/copy.js, which
// lib/phi-screen.js re-exports, so the notice and the server screen share one
// copy. Rendered by FreeText under
// every free-text field, and directly on every roleplay screen.
export default function SyntheticNotice({ id }) {
  return (
    <p className="phi-notice" id={id} role="note">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 4.5v4.2M8 11v.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <span>{PHI_NOTICE}</span>
    </p>
  );
}
