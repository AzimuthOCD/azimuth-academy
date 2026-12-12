import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../lib/auth.js";
import { overview, dueCount, CHECKPOINT_PASS } from "../../lib/learn.js";
import { attitudesStatus } from "../../lib/attitudes.js";
import { capstoneOpen, capstoneState, CAPSTONE_AFTER_MODULE } from "../../lib/capstone.js";
import { maintenanceDue } from "../../lib/maintenance.js";

export const dynamic = "force-dynamic";

function status(m) {
  if (m.state === "locked") return "Opens when the module before it is passed";
  if (!m.ready) return "Still being reviewed";
  if (m.state === "passed") return "Passed";
  if (m.awaitingRehearsal) return "Checkpoint passed. Rehearsal next";
  if (m.state === "content_done") return "Checkpoint next";
  if (m.state === "pretest_done") return "In progress";
  return "Ready to start";
}

export default async function Learn() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const mods = overview(user.id);
  const due = dueCount(user.id);
  const check = attitudesStatus(user.id).due;
  const capstone = capstoneState(user.id);
  const upkeep = maintenanceDue(user.id);
  const capstoneReached = capstone || capstoneOpen(user.id);

  return (
    <main>
      <h1>Your training</h1>
      {check && (
        <div className="card">
          <h2>Beliefs about exposure</h2>
          <p className="muted">A five minute check ({check.label.toLowerCase()}). {check.blocksFromModule ? `It comes before module ${check.blocksFromModule}.` : "It comes before your final signoff."}</p>
          <p><Link className="btn" href="/learn/attitudes">Start the check</Link></p>
        </div>
      )}
      {upkeep && (
        <div className="card">
          <h2>Maintenance</h2>
          <p className="muted">
            {[
              upkeep.sets.length === 1 ? `Review set ${upkeep.sets[0]} is ready.` : upkeep.sets.length ? `Review sets ${upkeep.sets.join(" and ")} are ready.` : "",
              upkeep.monthly ? `This month's rehearsal: ${upkeep.monthly}.` : "",
            ].filter(Boolean).join(" ") || "Nothing due right now."}
          </p>
          <p><Link className="btn" href="/learn/maintenance">Go to maintenance</Link></p>
        </div>
      )}
      {capstoneReached && (
        <div className="card">
          <h2>Capstone</h2>
          <p className="muted">
            {capstone === "passed"
              ? "Passed. Next is a live roleplay with your program supervisor, then their final signoff."
              : `One client from assessment to relapse prevention, now that modules 1 to ${CAPSTONE_AFTER_MODULE} are passed.`}
          </p>
          <p><Link className="btn" href="/learn/capstone">{capstone === "passed" ? "Look back at it" : capstone ? "Continue the capstone" : "Start the capstone"}</Link></p>
        </div>
      )}
      <div className="card">
        <h2>Daily review</h2>
        <p className="muted">
          {due ? `${due} question${due === 1 ? "" : "s"} due. About 15 minutes a day keeps what you've learned.` : "Nothing due right now. Questions come back here on a schedule as you work through the modules."}
        </p>
        {due > 0 && <p><Link className="btn" href="/daily">Start review</Link></p>}
      </div>
      <div className="card">
        <h2>Modules</h2>
        <p className="muted small">
          Each module starts with a short pretest that doesn&apos;t count, then the material in short sections with a question after each, then a checkpoint. {Math.round(CHECKPOINT_PASS * 100)}% on the checkpoint passes it. From module 3 a rehearsal pass is also needed.
        </p>
        <ol className="modules">
          {mods.map((m) => {
            const open = m.state !== "locked" && m.ready;
            const inner = (
              <>
                <span className="mod-num">{m.number}</span>
                <span>
                  <strong>{m.title}</strong>
                  <span className="small muted block">{status(m)}{m.checkpointBest != null ? ` · best checkpoint ${Math.round(m.checkpointBest * 100)}%` : ""}</span>
                </span>
              </>
            );
            return (
              <li key={m.number} className={open ? "" : "dim"}>
                {open ? <Link href={`/learn/${m.number}`} className="mod-row">{inner}</Link> : <div className="mod-row">{inner}</div>}
              </li>
            );
          })}
        </ol>
      </div>
    </main>
  );
}
