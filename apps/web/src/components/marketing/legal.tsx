export function LegalPage({
  title,
  updated,
  sections,
}: {
  title: string;
  updated: string;
  sections: { h: string; p: string }[];
}) {
  return (
    <div className="container-x py-16 sm:py-24">
      <h1 className="h-display max-w-3xl">{title}</h1>
      <p className="mt-4 text-sm text-ink-3">Last updated {updated}</p>
      <p className="mt-6 max-w-[68ch] rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm text-ink">
        Draft for review. This document has not yet been approved by legal counsel and will be finalised
        before paid launch.
      </p>
      <div className="prose-sb mt-8">
        {sections.map((s) => (
          <section key={s.h}>
            <h2>{s.h}</h2>
            <p>{s.p}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
