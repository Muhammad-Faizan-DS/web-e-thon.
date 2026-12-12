"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Check, Mail, Search, Send, UserRoundPlus, Users } from "lucide-react";
import { PlaneSticker } from "@/components/fun/stickers";
import { DataTable, Feedback } from "./common";
import { request, useAction, useResource } from "./client";

type Person = { id: string; name: string; email: string; section: string | null; isExternal: boolean; invited: boolean };
type SectionSummary = { name: string; total: number; invited: number };
type Roster = { sections: SectionSummary[]; people: Person[] };
type Enrolled = { candidateId: string; email: string; isExternal: boolean; temporaryPassword: string | null; key: string | null };
type Mode = "sections" | "people" | "email";

const TONES = ["mint", "sky", "sun", "pink", "lilac", "coral"] as const;
const NONE = "\u0000none";
/** The server accepts 100 picked people per request; bigger picks go in batches. */
const BATCH = 100;
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/**
 * Invite pre-registered candidates: whole class sections, a few picked people, or (for anyone without an account yet)
 * email addresses. Every invited candidate gets an in-app notification and a personal activation key.
 */
export function InvitePanel({ examId, onInvited }: { examId: string; onInvited: () => Promise<void> }) {
  const api = "/api/exams/" + examId;
  const roster = useResource<Roster>(api + "/roster");
  const refresh = async () => { await Promise.all([roster.reload(), onInvited()]); };
  const job = useAction(refresh);
  const [mode, setMode] = useState<Mode>("sections");
  const [sections, setSections] = useState<string[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [multiplier, setMultiplier] = useState("1");
  const [paste, setPaste] = useState(false);
  const [sent, setSent] = useState<{ count: number; who: string } | null>(null);
  const [created, setCreated] = useState<Enrolled[]>([]);

  const data = roster.data;
  const tone = useMemo(() => new Map((data?.sections ?? []).map(({ name }, index) => [name, TONES[index % TONES.length]])), [data]);
  const everyone = data?.people ?? [];
  const covered = (person: Person) => Boolean(person.section && sections.includes(person.section));
  const viaSections = everyone.filter((person) => !person.invited && covered(person)).length;
  const picked = everyone.filter((person) => !person.invited && !covered(person) && people.includes(person.id));
  const total = viaSections + picked.length;
  const term = query.trim().toLowerCase();
  const shown = everyone.filter((person) => (filter === "all" || (filter === NONE ? !person.section : person.section === filter)) &&
    (!term || `${person.name} ${person.email} ${person.section ?? ""}`.toLowerCase().includes(term)));
  const open = shown.filter((person) => !person.invited && !covered(person));
  const shownInvited = shown.filter((person) => person.invited).length;
  const accommodations = { timeMultiplier: Number(multiplier) || 1, allowPaste: paste };

  const toggle = (list: string[], value: string) => list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  const summary = [sections.length ? `${plural(viaSections, "person", "people")} from ${sections.join(", ")}` : "",
    picked.length ? `${plural(picked.length, "picked person", "picked people")}` : ""].filter(Boolean).join(" + ");

  function send() {
    const chosen = { sections: [...sections], people: picked.map(({ id }) => id) };
    const who = chosen.sections.length && !chosen.people.length ? chosen.sections.join(", ")
      : !chosen.sections.length && chosen.people.length <= 2 ? picked.map(({ name }) => name).join(" and ") : "";
    void job.run(async () => {
      let count = 0;
      for (let start = 0; start === 0 || start < chosen.people.length; start += BATCH) {
        const batch = chosen.people.slice(start, start + BATCH);
        const result = await request<Enrolled[]>(api + "/enrollments", "POST", {
          candidates: batch.map((candidateId) => ({ candidateId, ...accommodations })),
          sections: start === 0 ? chosen.sections.map((section) => ({ section, ...accommodations })) : [],
        });
        count += result.data.length;
      }
      setSections([]); setPeople([]); setSent({ count, who });
    }, "");
  }

  function byEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const candidates = String(fields.get("people")).split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean)
      .map((email) => ({ email, external: fields.has("external"), ...accommodations }));
    void job.run(async () => {
      const result = await request<Enrolled[]>(api + "/enrollments", "POST", { candidates });
      setCreated(result.data.filter((item) => item.temporaryPassword));
      setSent({ count: result.data.length, who: "" });
      form.reset();
    }, "");
  }

  const tabs: Array<[Mode, string, typeof Users]> = [["sections", "Whole sections", Users], ["people", "Pick people", UserRoundPlus], ["email", "By email", Mail]];
  return <section className="panel invite-panel no-print" aria-labelledby="invite-title">
    <div className="section-row"><div><h2 id="invite-title">Invite candidates</h2>
      <p className="muted">Send this exam to people who already have an account: a whole class section, or just one or two people.</p></div></div>
    <div className="tabs invite-tabs" role="tablist" aria-label="Who to invite">{tabs.map(([key, label, Icon]) =>
      <button key={key} type="button" role="tab" id={"invite-tab-" + key} aria-selected={mode === key} aria-controls="invite-body"
        onClick={() => setMode(key)}><Icon aria-hidden="true" size={15} />{label}</button>)}</div>

    {sent && <div className="invite-sent" role="status">
      <PlaneSticker className="invite-sent-sticker" />
      <div><strong>{sent.count ? `${plural(sent.count, "invite")} sent${sent.who ? " to " + sent.who : ""}` : "Invites updated"}</strong>
        <p>They&apos;ll see it in their notifications, and each one has a personal activation key in the list below.</p></div>
      <button type="button" className="link small" onClick={() => setSent(null)}>Dismiss</button></div>}
    <Feedback error={job.error || roster.error} pending={roster.pending} />

    <div id="invite-body" role="tabpanel" aria-labelledby={"invite-tab-" + mode}>
      {mode === "sections" && data && (data.sections.length ? <ul className="invite-sections">{data.sections.map((section) => {
        const left = section.total - section.invited;
        const on = sections.includes(section.name);
        return <li key={section.name}><button type="button" className={`invite-section tone-${tone.get(section.name)}`} aria-pressed={on}
          disabled={!left || job.busy} onClick={() => setSections((list) => toggle(list, section.name))}>
          <span className="invite-section-check" aria-hidden="true">{on ? <Check size={16} strokeWidth={3} /> : <Users size={16} />}</span>
          <span className="invite-section-name">{section.name}</span>
          <span className="invite-section-count">{plural(section.total, "student")}</span>
          <span className="invite-meter" aria-hidden="true"><span style={{ width: `${(section.invited / section.total) * 100}%` }} /></span>
          <span className="invite-section-note">{left ? (section.invited ? `${section.invited} already invited · ${left} to go` : "Nobody invited yet")
            : "Everyone is invited"}</span>
        </button></li>;
      })}</ul> : <p className="empty">No class sections yet. An administrator can set a section on the Users page, or with a
        {" "}<code>section</code> column in the CSV import. You can still <button type="button" className="link" onClick={() => setMode("people")}>pick people</button>.</p>)}

      {mode === "people" && data && <>
        <div className="directory-controls">
          <div className="filter-pills" role="group" aria-label="Filter by section">
            <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All<span className="count">{everyone.length}</span></button>
            {data.sections.map((section) => <button key={section.name} type="button" aria-pressed={filter === section.name}
              className={`tone-${tone.get(section.name)}`} onClick={() => setFilter(section.name)}>{section.name}<span className="count">{section.total}</span></button>)}
            {everyone.some((person) => !person.section) && <button type="button" aria-pressed={filter === NONE} onClick={() => setFilter(NONE)}>No section
              <span className="count">{everyone.filter((person) => !person.section).length}</span></button>}
          </div>
          <label className="directory-search invite-search"><span className="sr-only">Search candidates</span><Search aria-hidden="true" size={15} />
            <input type="search" value={query} placeholder="Search name, email or section…" onChange={(event) => setQuery(event.target.value)} /></label>
        </div>
        <div className="invite-list-head">
          <span className="muted">{plural(shown.length, "candidate")} shown{shownInvited ? ` · ${shownInvited} already invited` : ""}</span>
          <span className="compact">
            <button type="button" className="link small" disabled={!open.length} onClick={() => setPeople((list) => [...new Set([...list, ...open.map(({ id }) => id)])])}>Select all shown</button>
            <button type="button" className="link small" disabled={!people.length} onClick={() => setPeople([])}>Clear</button></span>
        </div>
        {shown.length ? <ul className="invite-people">{shown.map((person) => {
          const viaSection = !person.invited && covered(person);
          const locked = person.invited || viaSection;
          return <li key={person.id} data-state={person.invited ? "invited" : viaSection ? "section" : people.includes(person.id) ? "picked" : undefined}>
            <label className="check invite-person">
              <input type="checkbox" checked={locked || people.includes(person.id)} disabled={locked || job.busy}
                onChange={() => setPeople((list) => toggle(list, person.id))} />
              <span className="invite-person-text"><strong>{person.name}</strong><small>{person.email}</small></span>
              {person.section && <span className={`invite-chip tone-${tone.get(person.section)}`}>{person.section}</span>}
              {person.isExternal && <span className="pill external">External</span>}
              {person.invited ? <span className="pill" data-status="active">Invited</span> : viaSection ? <span className="muted small">with section</span> : null}
            </label></li>;
        })}</ul> : <p className="empty">{everyone.length ? "Nobody matches this search." : "There are no active candidate accounts yet."}</p>}
      </>}

      {mode === "email" && <form className="invite-email" onSubmit={byEmail}>
        <label>Candidate emails<textarea required name="people" placeholder={"student1@umt.edu.pk\nstudent2@umt.edu.pk"} />
          <small>One per line, for people without an account yet: each gets a candidate account and a temporary password.</small></label>
        <label className="check"><input type="checkbox" name="external" />Invite addresses outside the institution as external users</label>
        <button className="primary" disabled={job.busy}><Send aria-hidden="true" size={15} />Invite by email</button>
      </form>}
    </div>

    <div className="invite-footer">
      <fieldset className="compact invite-options"><legend className="sr-only">Accommodations for this batch</legend>
        <label>Time multiplier<input type="number" min="1" max="2" step=".05" value={multiplier} onChange={(event) => setMultiplier(event.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={paste} onChange={(event) => setPaste(event.target.checked)} />Allow paste</label>
      </fieldset>
      {mode !== "email" && <div className="invite-send">
        <span aria-live="polite">{total ? <><strong>{plural(total, "invite")}</strong> ready{summary ? ": " + summary : ""}</> : <span className="muted">Choose a section or people to invite.</span>}</span>
        <button type="button" className="primary" disabled={!total || job.busy} onClick={send}><Send aria-hidden="true" size={15} />
          {job.busy ? "Sending…" : total ? `Send ${plural(total, "invite")}` : "Send invites"}</button>
      </div>}
    </div>

    {created.length > 0 && <details open className="notice"><summary>New candidate accounts (share these temporary passwords now)</summary>
      <DataTable headers={["Email", "Temporary password", "Activation key"]} rows={created.map((item) => [
        <span key="email">{item.email}{item.isExternal && <span className="pill external">External</span>}</span>,
        <code key="pw">{item.temporaryPassword}</code>, <code key="key">{item.key ?? "—"}</code>])} /></details>}
  </section>;
}
