declare module 'signal-exit' {
  function onExit(
    callback: (code: number | null, signal: string | null) => void,
    options?: { alwaysLast?: boolean }
  ): () => void;
  export = onExit;
}
