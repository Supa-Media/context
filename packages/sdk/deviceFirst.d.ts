export function deviceFirst<Preview, Answer>(options: {
  device(): Preview | null | Promise<Preview | null>;
  server(): Answer | Promise<Answer>;
  show(page: Preview): void;
  drop(): void;
  refused(error: unknown): boolean;
  signal?: AbortSignal;
}): Promise<Answer>;
