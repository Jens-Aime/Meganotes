/** The name on the cover of a notebook: as big as it fits, broken between words rather than inside them. */
export function CoverTitle({ title }: { title: string }) {
  const longest = Math.max(4, ...title.split(/[\s-]+/).map((w) => [...w].length));
  return (
    <span className={"nb-name" + (longest > 13 ? " endless" : "")} lang="de" style={{ "--word": longest, "--all": Math.max(1, [...title].length) } as React.CSSProperties}>
      {title}
    </span>
  );
}
