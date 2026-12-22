import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SessionState } from '../lib/store';
import type { SendMode } from '../lib/settings';
import { entrySends } from '../lib/sendkey';
import { activePrefix, applyCommandPrefix, PREFIX_BYPASS } from '../lib/channels';
import { applyMarkup } from '../lib/automation';
import { renderPreview } from '../lib/preview';
import { renderSpan } from './OutputPane';
import { EmojiPicker } from './EmojiPicker';

interface Props {
  session: SessionState;
  /** Resting height of the box in lines (from settings). */
  minLines: number;
  /** How a command is sent: Enter, Ctrl+Enter, or a Send button only (Settings). */
  sendMode: SendMode;
  /** Spell-check the command box (off is lighter on slow machines). */
  spellCheckInput: boolean;
  /** Down arrow (when not browsing history) jumps the output to the newest line. */
  onJumpToLatest(): void;
  onResize(lines: number): void;
  onSend(text: string): void;
  onReconnect(): void;
  /** Hand the parent a function to drop text into the box (used by the colour composer). */
  registerInsert?(fn: (text: string) => void): void;
  /** Hand the parent a getter for the box's currently selected text (used to pre-fill the composer). */
  registerGetSelection?(fn: () => string): void;
  /** Hand the parent a function to focus the box (used when a click in the output returns focus). */
  registerFocus?(fn: () => void): void;
  /** Open the colour composer, seeded with the given text (the box's current selection, if any). */
  onColour?(selection: string): void;
  /** Open the highlight dialog for the active world. */
  onHighlight?(): void;
}

const MAX_LINES = 20;
// The box never rests shorter than this, so it stays at least as tall as the stacked action
// buttons down its right edge (😀 / 🎨 / 🖍 / 👁 / 🔤) and the two line up.
const MIN_LINES = 5;
const BOX_PADDING = 18; // vertical padding + border of .input

// Command drafts for every open session, by session id then channel-tab id, kept at module scope so
// they outlive the component. App.tsx keys the InputBar by session id, so switching to another open
// world REMOUNTS it from scratch — a half-typed pose held only in React state (and the Escape-undo
// buffer) was being wiped and left unrecoverable. Stashing drafts here means leaving a world and coming
// back restores exactly what was in the box. Cleared on app restart, like the rest of the live session.
const draftCache: Record<string, Record<string, string>> = {};

export function InputBar({ session, minLines, sendMode, spellCheckInput, onJumpToLatest, onResize, onSend, onReconnect, registerInsert, registerGetSelection, registerFocus, onColour, onHighlight }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // This session's drafts within the shared cache (the key never changes for a given mount). Starting
  // value is whatever was last in the box for the tab we're opening on, so a world switch is seamless.
  const worldDrafts = (draftCache[session.id] ??= {});
  const [value, setValue] = useState(() => worldDrafts[session.view] ?? '');
  const [lines, setLines] = useState(Math.max(MIN_LINES, minLines));
  // On-demand spell check: when live spell check is off, this turns the native checker on for the
  // box until the next send, so a quick check costs nothing the rest of the time.
  const [checkNow, setCheckNow] = useState(false);
  // In-game preview: swap the box for a read-only render of how the line will look once sent
  // (colours, bold/italic/underline, line breaks, white speech). Toggle with the 👁 button.
  const [preview, setPreview] = useState(false);
  // Emoji picker popover (the 😀 button next to the eye): a searchable grid + frequently-used row.
  const [pickerOpen, setPickerOpen] = useState(false);
  const histIdx = useRef<number | null>(null);   // null = not browsing history
  const draft = useRef('');
  // What Escape last cleared, so a second Escape can bring it back (one-level undo for a stray wipe).
  const cleared = useRef('');
  // Each channel tab keeps its OWN half-typed draft. The box isn't remounted when you switch tabs in
  // the same world, so without this a half-finished emote on Main would follow you to Tells. We stash
  // the text under the tab you leave and restore the tab you land on. Points at this session's slice of
  // the module cache above, so these per-tab drafts survive a world switch too.
  const tabDrafts = useRef<Record<string, string>>(worldDrafts);
  const prevView = useRef(session.view);
  const valueRef = useRef(value);

  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => { setLines(Math.max(MIN_LINES, minLines)); }, [minLines]);
  useEffect(() => { valueRef.current = value; }, [value]);
  // Switching channel tabs (same world, so the box isn't remounted): stash the current draft under the
  // tab we're leaving, restore the one for the tab we're entering, drop history browsing, and refocus.
  useEffect(() => {
    if (prevView.current !== session.view) {
      tabDrafts.current[prevView.current] = valueRef.current;
      const next = tabDrafts.current[session.view] ?? '';
      prevView.current = session.view;
      valueRef.current = next;
      histIdx.current = null;
      setValue(next);
    }
    ref.current?.focus();
  }, [session.view]);
  // Leaving this world (App.tsx remounts the InputBar per session) flushes the tab you're looking at
  // into the cache, so the pose is waiting in the box when you switch back. Tabs you'd already left
  // were stashed as you left them by the effect above.
  useEffect(() => () => { tabDrafts.current[prevView.current] = valueRef.current; }, []);
  // Let the parent focus the box on demand (a plain click in the output hands focus back here).
  useEffect(() => { registerFocus?.(() => ref.current?.focus()); }, [registerFocus]);

  // MUSHclient feel: if focus has drifted off the command box (after clicking the output, say), the
  // first printable keystroke brings it back and lands in the box — so a click to read the game text
  // never leaves you unable to type. Modifier combos and function keys are left alone, as is typing
  // inside another field, a button, or an open dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      if (!el || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const ae = document.activeElement as HTMLElement | null;
      if (ae === el) return;
      const tag = ae?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || ae?.isContentEditable) return;
      if (document.querySelector('.modal-backdrop')) return; // a dialog is open; leave its focus be
      el.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Let the parent insert text (e.g. from the colour composer). Text selected in the box is replaced
  // by it (the selection survives the dialog, since selectionStart/End persist through blur), which is
  // what colouring a phrase inside a pose wants. Otherwise an empty box takes the text as-is, and a box
  // with something in it gets the insert on its own new line at the end so it never gets jammed onto
  // an existing command.
  const insert = useCallback((t: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? 0, end = el?.selectionEnd ?? 0;
    const replacing = !!el && end > start;
    let caret = -1;   // -1 = end of the box
    setValue((v) => {
      if (replacing) { caret = start + t.length; return v.slice(0, start) + t + v.slice(end); }
      if (v.trim() === '') return t;
      return v.replace(/\n+$/, '') + '\n' + t;
    });
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const at = caret >= 0 ? caret : el.value.length;
      el.setSelectionRange(at, at);
    });
  }, []);
  useEffect(() => { registerInsert?.(insert); }, [registerInsert, insert]);

  // Drop a shortcode (e.g. ":santa:") in at the caret (replacing any selection), inline — the picker
  // uses this. The literal code is what sends; Lantern shows the emoji on display. Unlike `insert`
  // above it never breaks onto a new line, since it belongs mid-sentence. The box's selection
  // survives the picker taking focus (selectionStart/End persist through blur).
  const insertEmoji = useCallback((text: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? el?.value.length ?? 0;
    const end = el?.selectionEnd ?? start;
    setValue((v) => v.slice(0, start) + text + v.slice(end));
    requestAnimationFrame(() => {
      const e2 = ref.current; if (!e2) return;
      e2.focus();
      const at = start + text.length;
      e2.setSelectionRange(at, at);
    });
  }, []);

  // Expose the currently selected text (selectionStart/End survive blur, so the composer button
  // can read it even after focus moves to the button).
  const getSelection = useCallback(() => {
    const el = ref.current;
    return el ? el.value.slice(el.selectionStart, el.selectionEnd) : '';
  }, []);
  useEffect(() => { registerGetSelection?.(getSelection); }, [registerGetSelection, getSelection]);

  const lineHeight = () => {
    const el = ref.current;
    const lh = el ? parseFloat(getComputedStyle(el).lineHeight) : 22;
    return Number.isFinite(lh) ? lh : 22;
  };

  // The box rests at `lines` tall and grows with the text up to MAX_LINES. This is done with CSS
  // (field-sizing: content plus the min/max-height below in `lh` units), so no per-keystroke
  // measuring: an earlier JS version read scrollHeight on every keypress, forcing a full-page
  // reflow that stuttered badly against a long scrollback.

  // Drag the top edge to change the resting height; persisted on release.
  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startLines = lines;
    const lh = lineHeight();
    let current = startLines;
    const move = (ev: MouseEvent) => {
      current = Math.min(MAX_LINES, Math.max(MIN_LINES, Math.round(startLines + (startY - ev.clientY) / lh)));
      setLines(current);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (current !== minLines) onResize(current);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const send = () => {
    const text = value;
    onSend(text);
    setValue('');
    setCheckNow(false);
    setPreview(false);
    setPickerOpen(false);
    histIdx.current = null;
    draft.current = '';
  };

  // Leave preview and put the cursor back at the end of the box, ready to keep typing.
  const exitPreview = () => {
    setPreview(false);
    requestAnimationFrame(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  };

  // Keys while the preview is showing: Enter sends (same rule as the box), Escape goes back to editing.
  const onPreviewKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); exitPreview(); return; }
    if (e.key === 'Enter' && entrySends(sendMode, { mod: e.ctrlKey || e.metaKey, shift: e.shiftKey, value })) {
      e.preventDefault(); send();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const h = session.history;
    if (e.key === 'Enter') {
      // See src/lib/sendkey.ts. In "ctrl-enter" mode short lines still send on Enter (a quick
      // command, or a stack of short ones like directions), but a pose with a long line needs
      // Ctrl+Enter, so quick commands aren't a chore. Whatever doesn't send falls through to a new line.
      if (entrySends(sendMode, { mod: e.ctrlKey || e.metaKey, shift: e.shiftKey, value })) { e.preventDefault(); send(); return; }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      histIdx.current = null;
      // Clear on a box with text (stashing it); on an already-empty box, restore the last thing
      // Escape cleared. So a stray Escape is undone with one more Escape, and nothing is lost.
      if (value) {
        cleared.current = value;
        setValue('');
      } else if (cleared.current) {
        const back = cleared.current;
        setValue(back);
        requestAnimationFrame(() => { const el2 = ref.current; if (el2) { el2.focus(); el2.setSelectionRange(el2.value.length, el2.value.length); } });
      }
      return;
    }

    const caretOnFirstLine = el.value.lastIndexOf('\n', el.selectionStart - 1) === -1;
    const caretOnLastLine = el.value.indexOf('\n', el.selectionEnd) === -1;

    if (e.key === 'ArrowUp' && caretOnFirstLine && h.length) {
      e.preventDefault();
      if (histIdx.current === null) { draft.current = el.value; histIdx.current = h.length - 1; }
      else if (histIdx.current > 0) histIdx.current--;
      setValue(h[histIdx.current]);
      requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
      return;
    }
    if (e.key === 'ArrowDown' && caretOnLastLine) {
      if (histIdx.current !== null) {
        e.preventDefault();
        if (histIdx.current < h.length - 1) { histIdx.current++; setValue(h[histIdx.current]); }
        else { histIdx.current = null; setValue(draft.current); }
        return;
      }
      // Not browsing history: Down jumps the output to the newest line and re-follows it.
      e.preventDefault();
      onJumpToLatest();
      return;
    }
  };

  const disconnected = session.status === 'disconnected' || session.status === 'error';

  // The active channel tab's command prefix (see docs/channel-tabs.md): shown as a chip so it is
  // visible while typing, and named in the placeholder. Dimmed while the command starts with "\",
  // which sends that one command without it. Masked input never gets a prefix.
  const prefix = session.echo ? activePrefix(session.world.channelTabs, session.view) : '';
  const bypassing = !!prefix && value.startsWith(PREFIX_BYPASS);
  // The in-game preview renders exactly what a send would transmit: the tab prefix and the chat
  // markup go on first (so a pose whose markup can't fire shows its literal asterisks — honest),
  // then renderPreview resolves the colour/format codes, line breaks and white speech.
  const previewLines = useMemo(
    () => renderPreview(applyMarkup(session.world.markup, applyCommandPrefix(prefix, value).text), session.world.markup, {
      character: session.world.character,
      speechColour: session.world.speechColour,
    }),
    [prefix, value, session.world.markup, session.world.character, session.world.speechColour],
  );
  const showPreview = preview && session.echo && !disconnected;
  const sendHint = sendMode === 'ctrl-enter' ? 'Enter sends short commands; Ctrl+Enter for a long pose'
    : sendMode === 'button' ? 'Send button, or Ctrl+Enter; Enter makes a new line'
    : 'Shift+Enter for a new line, ↑ for history';
  const placeholder = !session.echo ? 'Password (hidden)'
    : prefix ? `${prefix.trimEnd()} … (sent with the prefix; start with ${PREFIX_BYPASS} to skip it once)`
    : `Type a command… (${sendHint})`;

  return (
    <div className={`input-bar ${session.echo ? '' : 'masked'}`}>
      <div className="input-grip" title="Drag to change the height of the command box" onMouseDown={startDrag} />
      {disconnected ? (
        <div className="input-offline">
          <span className="muted">Disconnected.</span>
          <button className="btn small" onClick={onReconnect}>Reconnect</button>
        </div>
      ) : (
        <div className="input-row">
          {prefix && (
            <span
              className={`input-prefix ${bypassing ? 'off' : ''}`}
              title={bypassing
                ? `Sent as typed, without "${prefix}" (the leading ${PREFIX_BYPASS} is removed)`
                : `Commands typed on this tab are sent as "${prefix}…". Start one with ${PREFIX_BYPASS} to send it without the prefix.`}
            >
              {prefix.trimEnd()}
            </span>
          )}
          {showPreview ? (
            <div
              className="input input-render"
              tabIndex={0}
              role="textbox"
              aria-readonly="true"
              title="How this will look in-game. Click, or press Esc, to edit."
              style={{ minHeight: `calc(${lines} * 1lh + ${BOX_PADDING}px)`, maxHeight: `calc(${MAX_LINES} * 1lh + ${BOX_PADDING}px)` }}
              onClick={exitPreview}
              onKeyDown={onPreviewKey}
            >
              {value.trim() === ''
                ? <span className="muted">Nothing to preview yet — type a pose, then toggle this on.</span>
                : previewLines.map((spans, li) => (
                    <div className="input-render-line" key={li}>{spans.length ? spans.map(renderSpan) : ' '}</div>
                  ))}
            </div>
          ) : (
            <textarea
              ref={ref}
              className="input"
              value={value}
              rows={1}
              spellCheck={session.echo && (spellCheckInput || checkNow)}
              placeholder={placeholder}
              style={{ minHeight: `calc(${lines} * 1lh + ${BOX_PADDING}px)`, maxHeight: `calc(${MAX_LINES} * 1lh + ${BOX_PADDING}px)` }}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={onKeyDown}
            />
          )}
          {session.echo && (
            // The small action buttons stack in a narrow column down the right edge, not in a row,
            // so they take one button's width instead of several.
            <div className="input-actions">
              {!showPreview && (
                <>
                  <div className="emoji-pick-wrap">
                    {pickerOpen && (
                      <EmojiPicker
                        onPick={(c) => insertEmoji(c)}
                        onClose={() => { setPickerOpen(false); ref.current?.focus(); }}
                      />
                    )}
                    <button type="button" className={`btn small ghost input-emoji ${pickerOpen ? 'on' : ''}`}
                      title="Insert an emoji" aria-expanded={pickerOpen}
                      onClick={() => setPickerOpen((o) => !o)}>😀</button>
                  </div>
                  {onColour && (
                    <button type="button" className="btn small ghost input-colour"
                      title="Compose coloured/gradient text to send. Select text here or in the output to pre-fill it."
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onColour(getSelection())}>🎨</button>
                  )}
                  {onHighlight && (
                    <button type="button" className="btn small ghost input-highlight"
                      title="Highlight a word or phrase so its appearances stand out (Ctrl+Alt+H). Select text in the output to pre-fill it."
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onHighlight()}>🖍</button>
                  )}
                </>
              )}
              <button type="button" className={`btn small ghost input-eye ${showPreview ? 'on' : ''}`}
                title={showPreview ? 'Back to editing' : 'Preview how this will look in-game'}
                onClick={() => (showPreview ? exitPreview() : setPreview(true))}>{showPreview ? '✎' : '👁'}</button>
              {!spellCheckInput && (
                <button type="button" className={`btn small ghost input-check ${checkNow ? 'on' : ''}`} title="Spell-check what's in the box now (it turns off again when you send)" onClick={() => { setCheckNow(true); ref.current?.focus(); }}>🔤</button>
              )}
            </div>
          )}
          {sendMode === 'button' && (
            <button type="button" className="btn primary input-send" title="Send this command (or press Ctrl+Enter)" onClick={() => { send(); ref.current?.focus(); }}>Send</button>
          )}
        </div>
      )}
    </div>
  );
}
