// Renders a content payload roughly the way an intern will meet it, so review
// is of the experience and not of raw JSON. Server component, no state.
//
// Answer keys, rationales, rubric points and hidden vignette profiles are
// shown here in a marked "reviewer only" block. Interns never get these from
// the server; the learner flow reads them server side to grade.

function List({ items, ordered }) {
  if (!items?.length) return null;
  const Tag = ordered ? "ol" : "ul";
  return <Tag>{items.map((x, i) => <li key={i}>{x}</li>)}</Tag>;
}

function Hidden({ children }) {
  return (
    <div className="reviewer-only">
      <p className="small reviewer-label">Reviewer only. Interns don&apos;t see this.</p>
      {children}
    </div>
  );
}

function Mcq({ p }) {
  return (
    <>
      <p className="stem">{p.stem}</p>
      <ol className="options" type="A">
        {(p.options || []).map((o, i) => (
          <li key={i} className={i === p.answer ? "correct" : ""}>{o}{i === p.answer ? <span className="small"> (correct)</span> : null}</li>
        ))}
      </ol>
      <Hidden><p><strong>Why:</strong> {p.rationale}</p></Hidden>
    </>
  );
}

export default function ContentPreview({ type, p }) {
  switch (type) {
    case "chunk":
      return (
        <>
          <h3>{p.title}</h3>
          {p.body ? p.body.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>) : (
            <p className="muted">
              {p.needs_paraphrase
                ? "No text yet. This slide summarizes IOCDF BTTI material, so its text isn't reproduced. It needs an original paraphrase before approval."
                : "No intern-facing text yet. The slide's raw text is below; the generator (or you) turns it into a short readable chunk."}
            </p>
          )}
          {p.lines?.length ? (
            <Hidden>
              <p className="small"><strong>Slide text as exported</strong></p>
              <List items={p.lines} />
              {p.speaker_notes?.length ? <><p className="small"><strong>Speaker notes</strong></p><List items={p.speaker_notes} /></> : null}
            </Hidden>
          ) : null}
        </>
      );
    case "retrieval_q":
    case "pretest_q":
    case "checkpoint_q":
      return <Mcq p={p} />;
    case "explain_why":
      return (
        <>
          <p className="stem">{p.prompt}</p>
          <Hidden>
            <p><strong>Model answer:</strong> {p.model_answer}</p>
            <p className="small"><strong>The grader looks for</strong></p>
            <List items={p.key_points} />
            {p.misconceptions?.length ? <><p className="small"><strong>Common misses</strong></p><List items={p.misconceptions} /></> : null}
          </Hidden>
        </>
      );
    case "scenario_q":
      return (
        <>
          <p>{p.scenario}</p>
          <p className="stem">{p.question}</p>
          <Hidden>
            <p><strong>Model answer:</strong> {p.model_answer}</p>
            <List items={p.key_points} />
          </Hidden>
        </>
      );
    case "worked_example": {
      const blanks = new Set(p.blanks || []);
      return (
        <>
          <h3>{p.title}</h3>
          <p className="small muted">Skill: {p.skill} · {p.fade === 0 ? "Fully worked" : p.fade === 1 ? "Partly faded" : "Mostly faded"}</p>
          <p>{p.case}</p>
          <ol>
            {(p.steps || []).map((s, i) => (
              <li key={i}>
                <strong>{s.label}.</strong>{" "}
                {p.fade > 0 && blanks.has(i) ? <span className="blank">Intern completes this step</span> : s.text}
              </li>
            ))}
          </ol>
          {p.fade > 0 && blanks.size ? (
            <Hidden>
              <p className="small"><strong>Hidden steps</strong></p>
              <ul>{[...blanks].map((i) => <li key={i}><strong>{p.steps?.[i]?.label}.</strong> {p.steps?.[i]?.text}</li>)}</ul>
            </Hidden>
          ) : null}
          {p.takeaway ? <p><strong>Takeaway:</strong> {p.takeaway}</p> : null}
        </>
      );
    }
    case "vignette": {
      const pr = p.profile || {};
      return (
        <>
          <h3>{p.title}</h3>
          <p className="small muted">{p.subtype} · difficulty: {p.difficulty}{p.severity ? ` · severity: ${p.severity}` : ""}{p.insight ? ` · insight: ${p.insight}` : ""}</p>
          <p>{p.presenting}</p>
          <Hidden>
            <p className="small"><strong>Obsessions</strong></p><List items={pr.obsessions} />
            <p className="small"><strong>Overt rituals</strong></p><List items={pr.overt_rituals} />
            <p className="small"><strong>Covert rituals</strong></p><List items={pr.covert_rituals} />
            <p className="small"><strong>Avoidance</strong></p><List items={pr.avoidance} />
            <p><strong>Reassurance seeking:</strong> {pr.reassurance_style}</p>
            {p.accommodation ? <p><strong>Family accommodation:</strong> {p.accommodation}</p> : null}
            {pr.parent ? <p><strong>Parent present:</strong> {pr.parent}</p> : null}
          </Hidden>
        </>
      );
    }
    case "rubric":
      return (
        <>
          <h3>{p.title}</h3>
          {p.skill ? <p className="small muted">Scores rehearsals of: {p.skill.replace(/_/g, " ")}</p> : null}
          {(p.items || []).map((it) => (
            <div key={it.id} className="rubric-item">
              <p><strong>{it.label}</strong></p>
              <ol className="small">{["1", "2", "3", "4"].map((k) => <li key={k} value={Number(k)}>{it.anchors?.[k]}</li>)}</ol>
            </div>
          ))}
        </>
      );
    case "attitudes_item":
      return (
        <>
          <p className="stem">{p.statement}</p>
          <p className="small muted">Construct: {p.construct}{p.reverse_scored ? " · reverse scored" : ""}</p>
          <p className="small muted">Part of the original attitudes check that stands in for the TBES. Labeled as a substitute wherever it appears.</p>
        </>
      );
    default:
      return <pre className="small">{JSON.stringify(p, null, 2)}</pre>;
  }
}
