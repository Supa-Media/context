/** Types for `htmlMocks.cjs`; see that file for the reasons. */

export interface HtmlFence {
  /** Closed mocks counted from 1; 0 for an unclosed fence. */
  index: number;
  from: number;
  to: number;
  bodyFrom: number;
  bodyTo: number;
  body: string;
  bytes: number;
  closed: boolean;
  line: number;
}

export declare const INLINE_MOCK_MAX_BYTES: number;
export declare const MOCK_TAG: string;
export declare const HTML_BLOCK_TAG: string;
export declare function htmlFences(text: string, tag?: string): HtmlFence[];
export declare function oversizedInlineMocks(text: string): HtmlFence[];
export declare function inlineMockRefusal(text: string): string | null;
export declare function htmlEmbeds(text: string): { name: string; line: number }[];
export declare function embedPath(notePath: string, name: string): string | null;
export declare function describeHtml(html: string, max?: number): { title: string; text: string };
export declare function utf8Bytes(text: string): number;
