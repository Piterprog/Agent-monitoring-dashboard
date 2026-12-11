/** A background run: a session started in a system temp folder (a plugin's helper run such as a summarizer, an eval or script
 *  run in a scratchpad) or in Agent Monitor's own folder (throwaway test sessions). People do not open projects there, so the
 *  dashboard keeps these out of the way: no card, no chat, no alert, no journal; their cost is one Usage row. */
const BACKGROUND = /^(?:\/private)?\/tmp(?:\/|$)|^(?:\/private)?\/var\/folders(?:\/|$)|^\/(?:Users|home)\/[^/]+\/\.agents-view(?:\/|$)|^\/root\/\.agents-view(?:\/|$)/;

export const isBackgroundCwd = (cwd: string | null | undefined): boolean => !!cwd && BACKGROUND.test(cwd);

/** A wider test in SQL, for a `cwd` column (GLOB: `*` crosses `/`): narrows the rows, then isBackgroundCwd decides. */
export const BACKGROUND_SQL = (col: string) => `(${col} = '/tmp' OR ${col} = '/private/tmp' OR ${col} GLOB '/tmp/*' OR ${col} GLOB '/private/tmp/*'`
  + ` OR ${col} = '/var/folders' OR ${col} GLOB '/var/folders/*' OR ${col} = '/private/var/folders' OR ${col} GLOB '/private/var/folders/*'`
  + ` OR ${col} GLOB '/Users/*/.agents-view' OR ${col} GLOB '/Users/*/.agents-view/*' OR ${col} GLOB '/home/*/.agents-view' OR ${col} GLOB '/home/*/.agents-view/*'`
  + ` OR ${col} = '/root/.agents-view' OR ${col} GLOB '/root/.agents-view/*')`;

/** hidden_at of a background run in the dashboard DB: hidden for good (new activity never undoes it), never listed as archived */
export const BACKGROUND_HIDE = 8.64e15;

/** The id of the one "Background runs" row in Usage and Analysis (not a session: never opened) */
export const BACKGROUND_KEY = 'background';
