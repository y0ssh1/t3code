import type { UniiincRequest, UniiincResult } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import { readChat, replyStatus } from "./UniiincChat.ts";

const site = "https://uniiinc.app";
function isChat(url: string, threadId: string) {
  const page = URL.parse(url);
  return (
    page?.origin === site &&
    !page.username &&
    !page.password &&
    /^\/maker\/chat\/?$/.test(page.pathname) &&
    page.searchParams.size === 1 &&
    page.searchParams.get("threadId") === threadId
  );
}

export function createUniiincWindow() {
  const windows = new Map<string, { window: Electron.BrowserWindow; login: boolean }>();
  const secured = new WeakSet<Electron.Session>();

  const run = Effect.fn("UniiincWindow.run")(function* ({ profile, action }: UniiincRequest) {
    const session = Electron.session.fromPartition("persist:t3-uniiinc-" + profile);
    const current = windows.get(profile);
    if (action.type === "disconnect") {
      current?.window.destroy();
      yield* Effect.promise(() => session.clearData());
      return "disconnected" as const;
    }
    if (current?.login) {
      if (action.type === "signIn") {
        if (current.window.isMinimized()) current.window.restore();
        current.window.show();
      }
      return "opened" as const;
    }
    current?.window.destroy();
    if (!secured.has(session)) {
      secured.add(session);
      session.setPermissionCheckHandler(() => false);
      session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
      session.on("will-download", (event) => event.preventDefault());
      session.webRequest.onBeforeRequest(({ url, resourceType }, respond) => {
        const page = URL.parse(url);
        const document = resourceType === "mainFrame" || resourceType === "subFrame";
        respond({
          cancel: document
            ? page?.origin !== site
            : !page || !["https:", "wss:", "data:", "blob:"].includes(page.protocol),
        });
      });
    }
    const login = action.type === "signIn";
    const window = new Electron.BrowserWindow({
      width: 1280,
      height: 900,
      title: "UNIIINC",
      show: login,
      skipTaskbar: !login,
      autoHideMenuBar: true,
      webPreferences: {
        session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        devTools: false,
        spellcheck: false,
      },
    });
    windows.set(profile, { window, login });
    window.once("closed", () => {
      if (windows.get(profile)?.window === window) windows.delete(profile);
    });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    const guard = (event: { url: string; preventDefault: () => void }) => {
      const page = URL.parse(event.url);
      if (
        page?.origin !== site ||
        page.username ||
        page.password ||
        (action.type === "check" &&
          page.pathname !== "/login" &&
          !isChat(event.url, action.threadId))
      )
        event.preventDefault();
    };
    contents.on("will-frame-navigate", guard);
    contents.on("will-redirect", guard);
    const close = () => {
      if (!window.isDestroyed()) window.destroy();
    };
    if (action.type === "signIn") {
      const complete = () => {
        if (contents.isDestroyed()) return;
        const url = URL.parse(contents.getURL());
        if (url?.origin === site && /^\/maker(?:\/|$)/.test(url.pathname)) close();
      };
      contents.on("did-finish-load", complete);
      contents.on("did-navigate-in-page", complete);
      void window.loadURL(site + "/login").catch(close);
      return "opened" as const;
    }
    if (action.type !== "check") return "unavailable" as const;
    const result = yield* Effect.gen(function* () {
      yield* Effect.promise(() => window.loadURL(site + "/maker/chat?threadId=" + action.threadId));
      const location = URL.parse(contents.getURL());
      if (location?.origin === site && location.pathname === "/login") return "signedOut" as const;
      if (!isChat(contents.getURL(), action.threadId)) return "unavailable" as const;
      const snapshot: unknown = yield* Effect.promise(() =>
        contents.executeJavaScriptInIsolatedWorld(1003, [{ code: readChat }]),
      );
      if (!isChat(contents.getURL(), action.threadId)) return "unavailable" as const;
      return replyStatus(action, snapshot, DateTime.toEpochMillis(yield* DateTime.now));
    }).pipe(Effect.ensuring(Effect.sync(close)));
    return result;
  });
  return {
    request: (request: UniiincRequest): Effect.Effect<UniiincResult> =>
      run(request).pipe(
        Effect.timeoutOption("15 seconds"),
        Effect.map(Option.getOrElse(() => "unavailable" as const)),
        Effect.catchCause(() => Effect.succeed("unavailable" as const)),
      ),
    close: () => {
      for (const { window } of windows.values()) window.destroy();
    },
  };
}
