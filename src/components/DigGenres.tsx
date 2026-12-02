import { useState } from "react";
import { Link } from "react-router";
import { SOURCE_LABEL, type ArtistGenres } from "../lib/discover";
import { getDiscovery } from "../lib/runtime";
import { friendlyError } from "../spotify/errors";
import { GenreInput, genrePath } from "./GenreInput";
import { ErrorBanner } from "./States";

/** "Dig into their genres": look the artist up on MusicBrainz and offer their genres. */
export function DigGenres({
  artistId,
  name,
}: {
  artistId: string;
  name: string;
}) {
  const api = getDiscovery();
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [data, setData] = useState<ArtistGenres | null>(null);
  const [error, setError] = useState<unknown>(null);

  if (!api || !name) return null;

  const load = async () => {
    setState("loading");
    setError(null);
    try {
      setData(await api.artistGenres(name, artistId));
      setState("done");
    } catch (e) {
      setError(e);
      setState("idle");
    }
  };

  const from = { mbid: data?.artist?.mbid, name };

  return (
    <>
      <h2 className="section-title">Dig into their genres</h2>
      {state !== "done" ? (
        <>
          <p className="meta">
            Explore the roots, the essentials and the new blood of {name}
            &rsquo;s sound.
          </p>
          <button
            className="btn btn-block"
            onClick={() => void load()}
            disabled={state === "loading"}
          >
            {state === "loading" ? "Looking them up…" : "Find their genres"}
          </button>
          {error != null && (
            <ErrorBanner
              message={friendlyError(error)}
              onRetry={() => void load()}
            />
          )}
        </>
      ) : (
        <div className="stack">
          {data?.genres.length ? (
            <>
              <div
                className="chips wrap"
                role="list"
                aria-label={`Genres of ${name}`}
              >
                {data.genres.slice(0, 10).map((g) => (
                  <Link
                    key={g.name}
                    role="listitem"
                    className="chip"
                    to={genrePath(g.name, from)}
                  >
                    {g.name}
                  </Link>
                ))}
              </div>
              <p className="meta">{tagSources(data)}</p>
            </>
          ) : (
            <p className="meta">
              Nobody has tagged {name}&rsquo;s genre yet. Type a genre you hear
              in their music. You can narrow it by country on the next page
              (e.g. dub, then UK).
            </p>
          )}
          <GenreInput
            from={from}
            placeholder={
              data?.genres.length
                ? "Or type another genre"
                : "Type a genre, e.g. dub"
            }
          />
        </div>
      )}
    </>
  );
}

function tagSources(data: ArtistGenres | null) {
  const seen = new Set(data?.genres.slice(0, 10).flatMap((g) => g.sources));
  const names = [...seen].map((s) =>
    s === "spotify" ? "Spotify" : SOURCE_LABEL[s],
  );
  return names.length
    ? `Genres from ${names.join(", ").replace(/, ([^,]*)$/, " and $1")}.`
    : "";
}
