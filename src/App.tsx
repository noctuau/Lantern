import { useCallback, useEffect, useRef, useState } from 'react';
import { store, useStore, MAIN_VIEW, type World } from './lib/store';
import { activePrefix, applyCommandPrefix, havenChannelTab, helpChannelTab } from './lib/channels';
import { cleanTyped, applyMarkup } from './lib/automation';
import { OutputPane } from './components/OutputPane';
import { ChannelStrip, UnreadPills } from './components/ChannelStrip';
import { InputBar } from './components/InputBar';
import { WorldEditor } from './components/WorldEditor';
import { ColourComposer } from './components/ColourComposer';
import { selectionColourCodes, selectionXtermCodes, selectionColourSeed } from './lib/selcolours';
import type { ColourMode } from './lib/gradient';
import { setSoundVolume } from './lib/sound';
import { AutomationPanel, type PanelTab } from './components/AutomationPanel';
import { StatusBar } from './components/StatusBar';
import { SettingsDialog, type SettingsTab } from './components/SettingsDialog';
import { HighlightDialog, buildHighlightTrigger } from './components/HighlightDialog';
import { Lightbox } from './components/Lightbox';
import { onOpenLightbox } from './lib/lightbox';
import { ProfileModal } from './components/ProfileModal';
import { onOpenProfile } from './lib/profileview';
import { applySettings, normalizeSettings, listSystemFonts, FALLBACK_FONTS, type AppSettings } from './lib/settings';
import type { UpdateInfo } from '../shared/updates';
import type { Trigger } from '../shared/types';

const NO_LINES: never[] = [];

export function App() {
  const s = useStore();
  const [worlds, setWorlds] = useState<World[]>([]);
  const [editing, setEditing] = useState<World | null>(null);
  const [automating, setAutomating] = useState<World | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab | undefined>(undefined);
  // The ☰ menu (world list + New/Import/Logs/Settings) replaces the old left sidebar. It opens as a
  // dropdown anchored under its button in the tab bar, so the output pane gets the full window width.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ x: 8, y: 44 });
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const toggleMenu = () => {
    const r = menuBtnRef.current?.getBoundingClientRect();
    if (r) setMenuPos({ x: r.left, y: r.bottom + 4 });
    setMenuOpen((o) => !o);
  };
  const [settings, setSettings] = useState<AppSettings>(() => normalizeSettings(null));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fonts, setFonts] = useState<string[]>(FALLBACK_FONTS);
  const [highlight, setHighlight] = useState<{ worldId: string; text: string } | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerSeed, setComposerSeed] = useState('');
  const [composerCodes, setComposerCodes] = useState<string | undefined>(undefined);
  const [composerMode, setComposerMode] = useState<ColourMode | undefined>(undefined);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; text: string; codes: string | null; xcodes: string | null; colourSeed: { text: string; codes: string; mode: ColourMode } | null; inOutput: boolean; inInput: boolean } | null>(null);
  // Bumped to open the find bar in whichever pane is on screen (Ctrl+F, the ☰ menu, the right-click
  // menu). An optional query pre-fills the box — the right-click uses the selected text.
  const [findReq, setFindReq] = useState<{ tick: number; query?: string }>({ tick: 0 });
  const requestFind = useCallback((query?: string) => setFindReq((r) => ({ tick: r.tick + 1, query })), []);
  // The image lightbox: clicking an image link in the output sets the URL here; the modal renders it.
  const [lightbox, setLightbox] = useState<string | null>(null);
  useEffect(() => onOpenLightbox(setLightbox), []);
  // The My Haven profile modal: a clicked "view @handle profile" pill sets the handle here.
  const [profileHandle, setProfileHandle] = useState<string | null>(null);
  useEffect(() => onOpenProfile(setProfileHandle), []);
  // Renaming a tab in place (just this open session), and dragging tabs to reorder them.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [dragOverTab, setDragOverTab] = useState<string | null>(null);
  const dragTab = useRef<string | null>(null);
  const startRename = (id: string) => { const sess = store.get(id); setRenameVal(sess?.label || sess?.world.name || ''); setRenaming(id); };
  const commitRename = (id: string) => { store.setLabel(id, renameVal); setRenaming(null); };
  const insertRef = useRef<(t: string) => void>(() => {});
  const registerInsert = useCallback((fn: (t: string) => void) => { insertRef.current = fn; }, []);
  const inputSelRef = useRef<() => string>(() => '');
  const registerGetSelection = useCallback((fn: () => string) => { inputSelRef.current = fn; }, []);
  const focusInputRef = useRef<() => void>(() => {});
  const registerFocus = useCallback((fn: () => void) => { focusInputRef.current = fn; }, []);

  // The current selection to colour: the command box wins (it survives blur), else the output pane.
  const grabSelection = useCallback(() => {
    const inSel = inputSelRef.current?.() ?? '';
    if (inSel.trim()) return inSel;
    return window.getSelection()?.toString() ?? '';
  }, []);
  const worldsRef = useRef<World[]>([]);
  worldsRef.current = worlds;

  const refreshWorlds = useCallback(async () => setWorlds(await window.lantern.worlds.list()), []);
  useEffect(() => { refreshWorlds(); }, [refreshWorlds]);

  // Give the store the custom colours so triggers that reference one ("custom:<id>") resolve live.
  const pushCustomColours = (s: AppSettings) => {
    store.setScrollback(s.scrollback);
    setSoundVolume(s.soundVolume / 100);
    store.customColours = Object.fromEntries(s.customColours.map((c) => [c.id, { fg: c.fg, bg: c.bg }]));
  };

  // The last update check (Settings › About); the startup check fills it in a few seconds after launch.
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  // Which Settings tab to open on; null = Text, or About while an update is waiting.
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);

  // The font list arrives behind the Settings dialog, never in front of it: the dialog opens at once with
  // whatever list is known (prefetched a few seconds after launch, else the fallback) and fills in when
  // Windows answers.
  const loadFonts = useCallback(() => { listSystemFonts().then((f) => { if (f !== FALLBACK_FONTS) setFonts(f); }).catch(() => {}); }, []);

  // Display settings: load once, apply as CSS variables, persist on change.
  useEffect(() => {
    window.lantern.settings.get().then((raw) => {
      const s = normalizeSettings(raw as Partial<AppSettings> | null); setSettings(s); applySettings(s); pushCustomColours(s);
      // Quiet startup check (installed builds only; main skips it from source or in smoke runs). A failure is silent here:
      // the About tab's own button reports errors.
      if (s.checkUpdates) setTimeout(() => { window.lantern.update.check(true).then((u) => { if (u) setUpdate(u); }).catch(() => {}); }, 8000);
      // Warm the font list so Settings has it ready (main caches it on disk too).
      setTimeout(loadFonts, 3000);
    });
  }, [loadFonts]);
  const saveSettings = useCallback(async (s: AppSettings) => {
    setSettings(s); applySettings(s); pushCustomColours(s);
    // Tell live sessions the new width (NAWS), so server-wrapped games follow it too.
    const paneCols = Math.max(60, Math.floor((window.innerWidth - 48) / 8.4));
    const rows = Math.max(20, Math.floor((window.innerHeight - 140) / 22));
    for (const id of store.order) window.lantern.session.resize(id, s.outputWidth || paneCols, rows);
    await window.lantern.settings.set(s as unknown as Record<string, unknown>);
  }, []);
  const openSettings = () => {
    setSettingsOpen(true);
    if (fonts === FALLBACK_FONTS) loadFonts();
  };

  // Ctrl+Alt+H: quick highlight for the active world, seeded with any selected output text.
  const openHighlight = useCallback(() => {
    const sess = store.active(); if (!sess) return;
    const text = (window.getSelection()?.toString() ?? '').trim().split('\n')[0] ?? '';
    setHighlight({ worldId: sess.world.id, text });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && !e.shiftKey && e.key.toLowerCase() === 'h') { e.preventDefault(); openHighlight(); }
      // Ctrl+F (Cmd+F) — find in the output, like a browser or editor.
      else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); requestFind(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openHighlight, requestFind]);

  // Right-click a selection in the output or command box to offer the colour composer.
  const openComposer = useCallback((seed: string) => { setComposerSeed(seed.trim()); setComposerCodes(undefined); setComposerMode(undefined); setComposerOpen(true); }, []);
  // "Edit colours": open the composer already loaded with the selection's text and its colours (as
  // truecolour stops, so they're exact) for tweaking. The composer spreads them as a gradient.
  const openColourEditor = useCallback((seed: { text: string; codes: string; mode: ColourMode }) => {
    setComposerSeed(seed.text.trim());
    setComposerCodes(seed.codes);
    setComposerMode(seed.mode);
    setComposerOpen(true);
  }, []);
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      const inOutput = !!t?.closest('.output');
      const inInput = !!t?.closest('.input');
      if (!inOutput && !inInput) return;
      // Read the selection from where the click is: the command box's own selection in the box,
      // the window selection over the output.
      const text = (inInput ? (inputSelRef.current?.() ?? '') : (window.getSelection()?.toString() ?? '')).trim();
      // Over the output there's always Find; in the command box we only step in for a selection,
      // so right-clicking with nothing selected keeps the native menu (Paste + spelling suggestions).
      if (inInput && !text) return;
      // Selected game-coloured output can also be copied back as backtick colour codes (truecolour or
      // xterm), or loaded into the composer with its colours. Captured now, while the selection is live.
      const codes = inOutput && text ? selectionColourCodes() : null;
      const xcodes = inOutput && text ? selectionXtermCodes() : null;
      const colourSeed = inOutput && text ? selectionColourSeed() : null;
      e.preventDefault();
      setCtxMenu({ x: e.clientX, y: e.clientY, text, codes, xcodes, colourSeed, inOutput, inInput });
    };
    document.addEventListener('contextmenu', onCtx);
    return () => document.removeEventListener('contextmenu', onCtx);
  }, [grabSelection]);
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtxMenu(null); };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', onKey); };
  }, [ctxMenu]);
  // Close the ☰ menu on any click outside it or on Escape (the menu stops its own clicks propagating).
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', onKey); };
  }, [menuOpen]);
  const addHighlight = async (t: Trigger) => {
    if (!highlight) return;
    const w = worldsRef.current.find((x) => x.id === highlight.worldId) ?? store.active()?.world;
    if (w) await saveWorld({ ...w, triggers: [...w.triggers, t] });
    setHighlight(null);
  };

  /** Persist one world and push it to any open session on it (which may hand back script variables it owns). */
  const saveWorld = useCallback(async (w0: World) => {
    // First save of a Haven world: pre-load its channel tabs (OOC/Guide/Newbie/tells + Help),
    // all disabled, so new players can just tick on what they want instead of configuring it.
    let w = w0;
    if (!w.seededDefaults && /(^|\.)havenrpg\.net$/i.test(w.host.trim()) && (w.channelTabs?.length ?? 0) === 0) {
      const nid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
      w = { ...w, seededDefaults: true, channelTabs: [
        { ...havenChannelTab(nid), enabled: false },
        { ...helpChannelTab(nid), enabled: false },
      ] };
    }
    // Apply to the live session, but never let that step block the disk write: a failure here
    // once meant edits (imported triggers, channel tabs, log settings) were live but never saved.
    let applied = w;
    try { applied = store.updateWorld(w); }
    catch (e) { console.error('Applying the world to the live session failed; saving to disk anyway', e); }
    const cur = worldsRef.current;
    const next = cur.some((x) => x.id === applied.id) ? cur.map((x) => (x.id === applied.id ? applied : x)) : [...cur, applied];
    worldsRef.current = next;
    setWorlds(next);
    const saved = await window.lantern.worlds.save(next);
    worldsRef.current = saved;
    setWorlds(saved);
    return saved.find((x) => x.id === applied.id) ?? applied;
  }, []);

  // Wire main-process events into the store once, and give the store its way back out.
  useEffect(() => {
    store.hooks = {
      send: (id, text) => { window.lantern.session.send(id, text); },
      worldChanged: (w) => { saveWorld(w); },
      loadScript: (worldId) => window.lantern.scripts.read(worldId),
      log: (id, text, kind, html) => { window.lantern.session.log(id, text, kind, html); },
    };
    const offs = [
      window.lantern.session.onText((id, text) => store.text(id, text)),
      window.lantern.session.onStatus((id, status, msg) => store.setStatus(id, status, msg)),
      window.lantern.session.onPrompt((id) => store.prompt(id)),
      window.lantern.session.onEcho((id, on) => store.setEcho(id, on)),
      window.lantern.session.onGmcp((id, pkg, data) => store.setGmcp(id, pkg, data)),
      window.lantern.session.onInfo((id, msg) => store.note(id, msg)),
    ];
    return () => offs.forEach((off) => off());
  }, [saveWorld]);

  // The width told to the server (NAWS): a fixed Output width if set, else the pane's own columns.
  const termSize = () => {
    const paneCols = Math.max(60, Math.floor((window.innerWidth - 48) / 8.4));
    const rows = Math.max(20, Math.floor((window.innerHeight - 140) / 22));
    return { width: settings.outputWidth || paneCols, height: rows };
  };

  const connect = async (world: World) => {
    const id = await window.lantern.session.connect(world.id, termSize());
    store.add(id, world);
  };

  // Worlds set to "Connect automatically when Lantern starts" open on their own at launch — once,
  // and only if a session for that world isn't already open (so it never double-connects).
  const autoConnected = useRef(false);
  useEffect(() => {
    if (autoConnected.current) return;
    autoConnected.current = true;
    window.lantern.worlds.list().then((list) => {
      for (const w of list) {
        if (!w.connectOnStart) continue;
        if (store.order.some((id) => store.get(id)?.world.id === w.id)) continue;
        void connect(w);
      }
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Reconnect reuses the same tab (keeping its scrollback and history) rather than opening a new one.
  const reconnect = async (sess: { id: string; world: World }) => {
    const id = await window.lantern.session.connect(sess.world.id, termSize());
    store.replace(sess.id, id, sess.world);
  };

  // Dev smoke test hook (see electron/main.ts). The throwaway world carries a demo trigger, alias,
  // Lua script and channel tab so the screenshot shows automation, scripting and capture end to end.
  useEffect(() => window.lantern.app.onSmoke(async ({ host, port, panel, view, auto }) => {
    const w = await window.lantern.worlds.create({
      name: `Smoke ${host}`, host, port, autoConnect: auto,
      // LANTERN_SMOKE_PANEL=world also logs the run in HTML (into the throwaway profile) and opens the world editor.
      logging: panel === 'world',
      log: { output: true, commands: true, notes: true, format: 'html', file: '{world}/%Y-%m-%d %H%M', worldNameHeader: true },
      triggers: [
        { id: 'smoke-hl', name: 'Highlight game name', pattern: 'aardwolf', regex: true, enabled: true, group: 'demo', ignoreCase: true, send: '', sendTo: 'world', highlight: '11', highlightBg: null, highlightLine: false, gag: false, oneShot: false },
        { id: 'smoke-note', name: 'Name prompt', pattern: 'thy name', regex: true, enabled: true, group: 'demo', ignoreCase: true, send: 'Trigger fired on "%0"', sendTo: 'output', highlight: null, highlightBg: null, highlightLine: false, gag: false, oneShot: true, script: 'on_name_prompt' },
      ],
      aliases: [
        { id: 'smoke-alias', name: 'look shortcut', pattern: 'l', regex: false, enabled: true, group: '', ignoreCase: true, send: 'look %1', sendTo: 'world' },
      ],
      // The Haven starter patterns plus one that copies the login banner, so a login screen lights the badge.
      // The "ooc " prefix shows in the input bar when LANTERN_SMOKE_VIEW=OOC.
      channelTabs: [{
        id: 'smoke-help', name: 'Help', enabled: true, keepInMain: false, trimBlanks: false, timestamps: true, notify: 'badge', commandPrefix: '',
        captureCommands: '^(help|look)\\b', captureQuietMs: 1500, messageGap: 0, colour: '14', patterns: [],
      }, {
        id: 'smoke-ooc', name: 'OOC', enabled: true, keepInMain: true, trimBlanks: true, timestamps: true, notify: 'badge', commandPrefix: 'ooc ',
        captureCommands: '', captureQuietMs: 1500, messageGap: 6, colour: '#dca9e6',
        patterns: [
          { id: 'smoke-p1', pattern: '^\\[OOC\\] ', ignoreCase: false, mode: 'capture' },
          { id: 'smoke-p2', pattern: '^\\[AFK\\]\\s*$', ignoreCase: false, mode: 'silence' },
          { id: 'smoke-p3', pattern: 'aardwolf|thy name', ignoreCase: true, mode: 'capture' },
        ],
      }],
    });
    await window.lantern.scripts.write(w.id, [
      '-- smoke-test script',
      'function on_name_prompt(name, line, wildcards)',
      '  SetVariable("last_prompt", wildcards[0])',
      '  ColourNote("#7fd37f", "", "Lua ", "yellow", "", name, "#7fd37f", "", " saw \\"" .. wildcards[0] .. "\\"; last_prompt = " .. GetVariable("last_prompt"))',
      'end',
    ].join('\n'));
    await connect(w);
    if (panel === 'highlight') setHighlight({ worldId: w.id, text: 'Aardwolf' });
    else if (panel === 'world') setTimeout(() => setEditing(w), 4500);
    else if (panel === 'about' || panel === 'presets') { setSettingsTab(panel); setSettingsOpen(true); }
    else if (panel === 'settings') {
      loadFonts(); setSettingsOpen(true);
      // Open the first font dropdown so the screenshot shows the list.
      setTimeout(() => (document.querySelector('.font-btn') as HTMLButtonElement | null)?.click(), 2500);
    }
    else if (panel) { setPanelTab(panel === 'script' ? 'script' : panel === 'channels' ? 'channels' : panel === 'options' ? 'options' : undefined); setAutomating(w); }
    setTimeout(() => sendCommandRef.current('look'), 3000);
    if (view) {
      // LANTERN_SMOKE_VIEW=<tab name> screenshots that channel tab instead of Main.
      setTimeout(() => {
        const sess = store.active();
        const tab = sess?.world.channelTabs.find((t) => t.name.toLowerCase() === view.toLowerCase());
        if (sess && tab) store.setView(sess.id, tab.id);
        // A command typed from the tab: its echo should appear in that tab, with the tab's prefix.
        setTimeout(() => sendCommandRef.current('who'), 600);
      }, 4000);
    }
  }), []);
  const sendCommandRef = useRef<(t: string) => void>(() => {});
  const markupTipShown = useRef(new Set<string>());

  const active = s.active();

  const sendCommand = async (raw: string) => {
    if (!active) return;
    if (active.status !== 'connected') { store.note(active.id, 'Not connected.', 'error'); return; }
    // Masked input (a password) is never cleaned, expanded, prefixed or echoed.
    if (!active.echo) { await window.lantern.session.send(active.id, raw); return; }
    // Typed commands only (a script's Execute calls store.execute directly): first tidy smart
    // punctuation into ASCII (Settings › "Tidy what I type"), then a channel tab's command
    // prefix goes on, then aliases, stacking and speedwalk see the whole thing.
    // The echo and log show what was sent; history keeps what was typed (tidied).
    const typed = settings.cleanInput ? cleanTyped(raw) : raw;
    const { text: prefixed } = applyCommandPrefix(activePrefix(active.world.channelTabs, active.view), typed);
    // Emoji shortcodes are NOT expanded here: the literal :santa: goes out on the wire, so clients
    // that don't translate still see the code. Lantern only resolves it for display (see OutputPane).
    // *italic* / **bold** / __underline__ → the world's format codes, in listed chat commands only (Options tab).
    const text = applyMarkup(active.world.markup, prefixed);
    // With the option off, say once per world when a chat command carried markup that would have been converted.
    if (!active.world.markup.enabled && !markupTipShown.current.has(active.world.id)
      && applyMarkup({ ...active.world.markup, enabled: true }, prefixed) !== prefixed) {
      markupTipShown.current.add(active.world.id);
      store.note(active.id, 'Sent as typed. To send *word* as italics (and **bold**, __underline__), turn on "Chat markup" under ⚡ Automation › Options for this world.');
    }
    store.input(active.id, text, true, typed, settings.echoInput);
    store.execute(active.id, text, false);
    // Haven: `remember <keyword> <name>` assigns a name — auto-highlight that name in the colour set
    // under Settings › Colours › Remembered names, so the person stands out from now on.
    void autoHighlightRemembered(active, typed);
  };

  sendCommandRef.current = sendCommand;

  // When the typed command is a `remember`, add a one-off Highlights trigger for the name it assigns.
  // Matches only "remember"/"rem" as the whole first word (so "remove", "reminisce"… are left alone),
  // and only when there's a keyword AND a name after it.
  const REMEMBER_RE = /^\s*(?:remember|rem)\b\s+\S+\s+(\S.*?)\s*$/i;
  const autoHighlightRemembered = async (sess: ReturnType<typeof store.active>, typed: string) => {
    if (!sess || !settings.rememberHighlight.enabled) return;
    const m = REMEMBER_RE.exec(typed);
    if (!m) return;
    const name = m[1].trim();
    if (!name) return;
    const w = worldsRef.current.find((x) => x.id === sess.world.id) ?? sess.world;
    // Don't pile up duplicates: skip if a Highlights trigger for this exact name already exists.
    const label = `Highlight: ${name}`.toLowerCase();
    if (w.triggers.some((t) => t.group === 'Highlights' && t.name.toLowerCase() === label)) return;
    const t = buildHighlightTrigger(name, settings.rememberHighlight.colour, true, false, false);
    await saveWorld({ ...w, triggers: [...w.triggers, t] });
    store.note(sess.id, `Now highlighting "${name}". Recolour or remove it under ⚡ Automation › Triggers › Highlights.`);
  };

  const closeSession = async (id: string) => {
    const sess = store.get(id);
    if (sess && sess.status === 'connected') await window.lantern.session.disconnect(id);
    store.remove(id);
  };

  const deleteWorld = async (w: World) => {
    if (!confirm(`Delete "${w.name}"? This can't be undone.`)) return;
    setWorlds(await window.lantern.worlds.save(worlds.filter((x) => x.id !== w.id)));
    setEditing(null);
  };

  /** Open the automation panel on the latest saved copy of a world. */
  const openAutomation = (w: World, tab?: PanelTab) => { setPanelTab(tab); setAutomating(worlds.find((x) => x.id === w.id) ?? w); };

  return (
    <div className="app">
      <main className="main">
        <div className="tabs">
          <button
            ref={menuBtnRef}
            className={`icon-btn menu-btn ${update?.newer ? 'has-update' : ''}`}
            title="Worlds and menu"
            onClick={(e) => { e.stopPropagation(); toggleMenu(); }}
          >☰</button>
          {s.order.map((id) => {
            const sess = s.get(id)!;
            return (
              <div
                key={id}
                className={`tab ${id === s.activeId ? 'active' : ''} status-${sess.status} ${dragOverTab === id ? 'drag-over' : ''}`}
                title={`${sess.world.name} — ${sess.world.host}:${sess.world.port}`}
                draggable={renaming !== id}
                onClick={() => store.setActive(id)}
                onDragStart={(e) => { dragTab.current = id; e.dataTransfer.effectAllowed = 'move'; }}
                onDragOver={(e) => { if (dragTab.current && dragTab.current !== id) { e.preventDefault(); setDragOverTab(id); } }}
                onDragLeave={() => setDragOverTab((d) => (d === id ? null : d))}
                onDrop={(e) => { e.preventDefault(); if (dragTab.current) store.moveTab(dragTab.current, id); dragTab.current = null; setDragOverTab(null); }}
                onDragEnd={() => { dragTab.current = null; setDragOverTab(null); }}
              >
                <span className="dot" />
                {renaming === id ? (
                  <input
                    className="tab-rename"
                    autoFocus
                    value={renameVal}
                    placeholder={sess.world.name}
                    spellCheck={false}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameVal(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); commitRename(id); }
                      else if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); }
                    }}
                    onBlur={() => commitRename(id)}
                  />
                ) : (
                  <span className="tab-name" title="Double-click to rename this tab" onDoubleClick={(e) => { e.stopPropagation(); startRename(id); }}>
                    {sess.label || sess.world.name}
                  </span>
                )}
                {sess.unread > 0 && id !== s.activeId && <span className="badge">{sess.unread}</span>}
                <button className="tab-close" title="Close" onClick={(e) => { e.stopPropagation(); closeSession(id); }}>×</button>
              </div>
            );
          })}
          {s.order.length === 0 && <div className="tab-hint">Open the ☰ menu to pick a world.</div>}
          <span className="spacer" />
        </div>

        {active ? (
          <>
            <ChannelStrip key={`strip-${active.id}`} session={active} onEdit={() => openAutomation(active.world, 'channels')} />
            <OutputPane key={`out-${active.id}`} lines={active.lines} partial={active.partial} autoScroll={settings.autoScroll} visible={active.view === MAIN_VIEW} extras={<UnreadPills session={active} />} onReturnFocus={() => focusInputRef.current()} openFind={findReq} />
            {active.world.channelTabs.filter((t) => t.enabled).map((t) => (
              <OutputPane
                key={`out-${active.id}-${t.id}`}
                lines={active.channels[t.id]?.lines ?? NO_LINES}
                timestamps={t.timestamps}
                lineGap={t.messageGap}
                autoScroll={settings.autoScroll}
                visible={active.view === t.id}
                emptyHint={`Nothing captured for ${t.name || 'this tab'} yet. Lines matching its patterns will show here with the time they arrived.`}
                extras={<UnreadPills session={active} />}
                onReturnFocus={() => focusInputRef.current()}
                openFind={findReq}
              />
            ))}
            <InputBar
              key={`in-${active.id}`}
              session={active}
              minLines={settings.inputLines}
              sendMode={settings.sendMode}
              spellCheckInput={settings.inputSpellCheck}
              onJumpToLatest={() => { const o = document.querySelector('.output-wrap:not(.hidden) .output') as HTMLElement | null; if (o) o.scrollTop = o.scrollHeight; }}
              onResize={(lines) => saveSettings({ ...settings, inputLines: lines })}
              onSend={sendCommand}
              onReconnect={() => reconnect(active)}
              registerInsert={registerInsert}
              registerGetSelection={registerGetSelection}
              registerFocus={registerFocus}
              onColour={(sel) => openComposer(sel.trim() || grabSelection().trim())}
              onHighlight={openHighlight}
            />
            <StatusBar session={active} onToggleAutomation={() => store.setAutomation(active.id, !active.automation)} />
          </>
        ) : (
          <div className="welcome">
            <div className="welcome-mark">🏮</div>
            <h1>Lantern</h1>
            <p>A fresh light on old worlds.</p>
            <p className="muted">Open the ☰ menu to pick a world, add one, or import your MUSHclient .MCL files.</p>
            <button className="btn" onClick={(e) => { e.stopPropagation(); toggleMenu(); }}>☰ Open menu</button>
          </div>
        )}
      </main>

      {menuOpen && (
        <div className="main-menu" style={{ left: menuPos.x, top: menuPos.y }} onClick={(e) => e.stopPropagation()}>
          <div className="main-menu-list">
            {worlds.length === 0 && <div className="muted small pad">No worlds yet. Add one below.</div>}
            {[...worlds].sort((a, b) => a.name.localeCompare(b.name)).map((w) => (
              <div key={w.id} className="world">
                <div className="world-main" title={`${w.name} — ${w.host}:${w.port}\nClick to connect`} onClick={() => { connect(w); setMenuOpen(false); }}>
                  <div className="world-name">{w.name}</div>
                  <div className="world-host muted">{w.host}:{w.port}</div>
                </div>
                <div className="world-actions">
                  <button className="icon-btn" title="Triggers, aliases, timers" onClick={() => { openAutomation(w); setMenuOpen(false); }}>⚡</button>
                  <button className="icon-btn" title="Edit" onClick={() => { setEditing(w); setMenuOpen(false); }}>✎</button>
                  <button className="icon-btn danger" title="Delete this world" onClick={() => { deleteWorld(w); setMenuOpen(false); }}>🗑</button>
                </div>
              </div>
            ))}
          </div>
          <div className="main-menu-foot">
            {active && <button className="btn ghost" title="Search this world's output (Ctrl+F)" onClick={() => { setMenuOpen(false); requestFind(); }}>🔍 Find in output</button>}
            <button className="btn" onClick={async () => { setMenuOpen(false); setEditing(await window.lantern.worlds.create()); }}>+ New world</button>
            <button className="btn ghost" onClick={async () => { setMenuOpen(false); await window.lantern.worlds.importMcl(); refreshWorlds(); }}>Import .MCL</button>
            <button className="btn ghost" onClick={() => { setMenuOpen(false); window.lantern.app.openLogs(); }}>Open logs folder</button>
            {active && <button className="btn ghost" title="Triggers, aliases, timers and channel tabs for this world" onClick={() => { setMenuOpen(false); openAutomation(active.world); }}>⚡ Automation</button>}
            <button className={`btn ghost ${update?.newer ? 'has-update' : ''}`} title={update?.newer ? `Lantern v${update.latest} is available: see Settings › About` : undefined} onClick={() => { setMenuOpen(false); openSettings(); }}>⚙ Settings</button>
          </div>
        </div>
      )}

      {editing && (
        <WorldEditor
          world={editing}
          onSave={async (w) => { await saveWorld(w); setEditing(null); }}
          onDelete={deleteWorld}
          onClose={() => { setEditing(null); refreshWorlds(); }}
        />
      )}

      {ctxMenu && (
        <div className="ctx-menu" style={{ left: ctxMenu.x, top: ctxMenu.y }} onClick={(e) => e.stopPropagation()}>
          {ctxMenu.inInput && ctxMenu.text && (
            <button type="button" className="ctx-item" onClick={() => { void navigator.clipboard.writeText(ctxMenu.text); insertRef.current(''); setCtxMenu(null); }}>
              ✂️ Cut
            </button>
          )}
          {ctxMenu.text && (
            <button type="button" className="ctx-item" onClick={() => { void navigator.clipboard.writeText(ctxMenu.text); setCtxMenu(null); }}>
              📋 Copy
            </button>
          )}
          {ctxMenu.inInput && (
            <button type="button" className="ctx-item" onClick={() => { void navigator.clipboard.readText().then((clip) => { if (clip) insertRef.current(clip); }).catch(() => {}); setCtxMenu(null); }}>
              📥 Paste
            </button>
          )}
          {ctxMenu.inOutput && (
            <button type="button" className="ctx-item" onClick={() => { requestFind(ctxMenu.text || undefined); setCtxMenu(null); }}>
              🔍 {ctxMenu.text ? `Find “${ctxMenu.text.length > 24 ? ctxMenu.text.slice(0, 24) + '…' : ctxMenu.text}”` : 'Find in output'}
            </button>
          )}
          {ctxMenu.text && (
            <button type="button" className="ctx-item" onClick={() => { openComposer(ctxMenu.text); setCtxMenu(null); }}>
              🎨 Colour composer
            </button>
          )}
          {ctxMenu.colourSeed && (
            <button type="button" className="ctx-item" onClick={() => { openColourEditor(ctxMenu.colourSeed!); setCtxMenu(null); }}>
              🖌️ Edit colours
            </button>
          )}
          {ctxMenu.codes && (
            <button type="button" className="ctx-item" onClick={() => { void navigator.clipboard.writeText(ctxMenu.codes!); setCtxMenu(null); }}>
              🎨 Copy colour codes (HTML)
            </button>
          )}
          {ctxMenu.xcodes && (
            <button type="button" className="ctx-item" onClick={() => { void navigator.clipboard.writeText(ctxMenu.xcodes!); setCtxMenu(null); }}>
              🎨 Copy xterm codes
            </button>
          )}
        </div>
      )}

      {composerOpen && (
        <ColourComposer
          initialText={composerSeed}
          initialCodes={composerCodes}
          initialMode={composerMode}
          presets={settings.presets}
          htmlPresets={settings.htmlPresets}
          onSavePreset={(p, mode) => {
            const key = mode === 'html' ? 'htmlPresets' : 'presets';
            const list = settings[key];
            // Keep the favourite flag if we're replacing a preset that was already starred.
            const prev = list.find((x) => x.name === p.name);
            const saved = prev?.fav ? { ...p, fav: true } : p;
            const next = list.some((x) => x.name === p.name) ? list.map((x) => (x.name === p.name ? saved : x)) : [...list, saved];
            saveSettings({ ...settings, [key]: next });
          }}
          onToggleFavourite={(name, mode) => {
            const key = mode === 'html' ? 'htmlPresets' : 'presets';
            const list = settings[key].map((x) => (x.name === name ? (x.fav ? { name: x.name, codes: x.codes } : { ...x, fav: true }) : x));
            saveSettings({ ...settings, [key]: list });
          }}
          onInsert={(t) => insertRef.current(t)}
          onClose={() => setComposerOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          fonts={fonts}
          onSave={async (s) => { await saveSettings(s); setSettingsOpen(false); setSettingsTab(null); }}
          onClose={() => { setSettingsOpen(false); setSettingsTab(null); }}
          initialTab={settingsTab ?? (update?.newer ? 'about' : 'text')}
          update={update}
          onUpdate={setUpdate}
        />
      )}

      {highlight && (
        <HighlightDialog
          worldName={worlds.find((x) => x.id === highlight.worldId)?.name ?? 'this world'}
          initialText={highlight.text}
          customColours={settings.customColours}
          onSave={addHighlight}
          onClose={() => setHighlight(null)}
        />
      )}

      {automating && (
        <AutomationPanel
          world={automating}
          initialTab={panelTab}
          customColours={settings.customColours}
          onSave={async (w) => { const saved = await saveWorld(w); setAutomating(saved); return saved; }}
          onReloadScript={() => store.reloadLua(automating.id)}
          onClose={() => { setAutomating(null); setPanelTab(undefined); }}
        />
      )}

      {lightbox && <Lightbox url={lightbox} onClose={() => setLightbox(null)} />}
      {profileHandle && <ProfileModal handle={profileHandle} onClose={() => setProfileHandle(null)} />}
    </div>
  );
}
