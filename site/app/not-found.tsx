import Link from "next/link";

export default function Missing() {
  return (
    <article className="page">
      <header>
        <h1>No such file.</h1>
        <p className="lede">This address leads nowhere.</p>
      </header>
      <p>
        <Link className="button primary" href="/">
          Back to the galaxy
        </Link>
      </p>
    </article>
  );
}
