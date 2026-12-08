// HARD RULE 1. The server-side identifier screen must block every shape of
// identifier listed in the spec, and must NOT block ordinary training answers,
// or interns will learn to fight it. Both lists are load-bearing: add a case
// to BLOCK when something slips through, and to PASS when the screen
// over-reaches.
import { screenText, PHI_NOTICE } from "../lib/phi-screen.js";
import { check, done } from "./_harness.mjs";

const BLOCK = [
  ["person_name", "My client Sarah Mitchell washes her hands 40 times a day."],
  ["person_name", "Worked with david Thompson on his checking hierarchy."],
  ["person_name", "The client, named Bethany, fears contamination."],
  ["person_name", "Her name is Rosalind and she checks the stove."],
  ["dob_keyword", "DOB 4/12 and she started ERP last spring."],
  ["dob_keyword", "He was born on a Tuesday in the spring."],
  ["full_date", "Intake was on 03/14/2024."],
  ["full_date", "First session March 14, 2024 went well."],
  ["full_date", "Seen on 14 March 2024 for assessment."],
  ["full_date", "Reassessed 2024-03-14."],
  ["phone", "Call her at (469) 555-0182 if she cancels."],
  ["phone", "Mobile 214.555.0199."],
  ["phone", "Text 2145550199 for scheduling."],
  ["email", "Her email is client.name@example.com."],
  ["street_address", "She lives at 412 Oak Hollow Dr near the school."],
  ["street_address", "He rents at 77 elm st, apt 4."],
  ["street_address", "Mailing address PO Box 2210."],
  ["zip_state", "Lives near Plano, TX 75024."],
  ["record_number", "MRN 448201 in the chart."],
  ["record_number", "Patient ID 99812 was flagged."],
  ["record_number", "Account number 55123 on file."],
  ["record_number", "Reference 12345678."],
  ["ssn", "SSN 123-45-6789."],
];

const PASS = [
  "The client fears that touching a doorknob without washing will make him sick.",
  "If I'm exposed to the stove and don't check it, then the house will burn down.",
  "Y-BOCS dropped from 28 to 16 over 12 weeks, a 43% reduction, which counts as a response.",
  "SUDS was 8 at the start and 7 at the end. She stayed with the uncertainty anyway.",
  "Washing up to 15 times a day, 30 seconds each, only before meals and after the bathroom.",
  "Drive over bumps first with a passenger, then alone, then near pedestrians.",
  "Spend 15 minutes on the road without checking the mirrors.",
  "Repeat it 3 times before the drive home.",
  "Will Exposure help here? Hope it does.",
  "Grace under pressure is not the target; tolerating uncertainty is.",
  "Victor Meyer added response prevention in 1966.",
  "Foa and Kozak (1986) proposed emotional processing theory; Michelle Craske developed inhibitory learning.",
  "Discuss the case with Ann Varghese, LPC, in consultation.",
  "Lukas Snear reviewed the hierarchy.",
  "Week 4 rehearsal focused on declining reassurance.",
  "Ask what the client learned. Assign homework for 5 days.",
  "The client prays the Hail Mary to neutralize thoughts about God.",
  "CY-BOCS at intake was 24; OCI-R was 31.",
  "",
];

for (const [rule, text] of BLOCK) {
  const r = screenText(text);
  check(`blocks ${rule}: ${text}`, !r.ok && r.hits.some((h) => h.id === rule), `hits: ${JSON.stringify(r.hits.map((h) => h.id))}`);
}
for (const text of PASS) {
  const r = screenText(text);
  check(`passes: ${text}`, r.ok, `hits: ${JSON.stringify(r.hits.map((h) => h.id))}`);
}

// Messages name the kind of identifier and never echo the matched text.
const r = screenText("My client Sarah Mitchell, 469-555-0182.");
check("messages never echo the text", r.hits.every((h) => !h.message.includes("Sarah") && !h.message.includes("555")));
check("notice text is the spec text", PHI_NOTICE === "Synthetic cases only. Never enter client names, dates, locations, or identifying details.");

done("phi screen");
