// Fixed interface copy that both server and client code need. No imports, so
// a client component can use it without pulling server modules into the
// browser bundle.

// The sentence under every free-text field and on every roleplay screen.
// lib/phi-screen.js re-exports it; one copy, so it cannot drift.
export const PHI_NOTICE =
  "Synthetic cases only. Never enter client names, dates, locations, or identifying details.";

// Role values as stored, with the label people see. Plain data in a module
// with no "use client", so server and client components can both read it.
export const ROLE_OPTIONS = [
  ["intern", "Intern"],
  ["program_supervisor", "Program supervisor"],
  ["site_supervisor", "Azimuth site supervisor"],
  ["admin", "Admin"],
];
export const roleLabel = (r) => ROLE_OPTIONS.find(([v]) => v === r)?.[1] || r;
