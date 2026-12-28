/** One console search result: a path the caller may see, and lines from it. */
export interface SearchHit {
  path: string;
  title: string;
  snippets: string[];
  /** Found by what the note is about, not by the words typed ("Same topic, different words"). */
  meaningOnly?: boolean;
  /** Has some of the words typed, not all of them (the projection's relaxed any-word pass). */
  loose?: boolean;
  /**
   * How close a meaning half's match is (bge-m3 cosine, 0 to 1). Only a
   * meaning half sets it: the palette ranks those rows across workspaces by
   * it, and hides the ones under `MEANING_EXTRA_FLOOR_WITH_WORDS` when the
   * words found notes with every word.
   */
  closeness?: number;
}

/** A merged hit without the mark an assistant's turn reads (`untrusted`): the console shows a person their own note. */
export const shownHit = ({ untrusted: _untrusted, ...hit }: SearchHit & { untrusted?: boolean }): SearchHit => hit;
