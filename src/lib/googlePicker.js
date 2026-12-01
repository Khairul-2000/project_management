import { getPickerConfig } from "./db";

let scriptPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.async = true;
    el.onload = resolve;
    el.onerror = () => reject(new Error("Could not load Google Picker. Check your connection or ad blocker."));
    document.head.appendChild(el);
  });
}

function loadPickerApi() {
  if (!scriptPromise) {
    scriptPromise = loadScript("https://apis.google.com/js/api.js")
      .then(
        () =>
          new Promise((resolve, reject) => {
            window.gapi.load("picker", { callback: resolve, onerror: () => reject(new Error("Picker failed to load")) });
          })
      )
      .catch((err) => {
        scriptPromise = null;
        throw err;
      });
  }
  return scriptPromise;
}

/**
 * Opens Google's own file picker limited to spreadsheets.
 * Resolves { id, name } when the user picks one, or null if they cancel.
 * Picking a file is what grants the app access to it (drive.file scope).
 */
export async function pickSpreadsheet() {
  const [cfg] = await Promise.all([getPickerConfig(), loadPickerApi()]);
  const { google } = window;
  return new Promise((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS)
      .setIncludeFolders(false)
      .setMode(google.picker.DocsViewMode.LIST);
    const picker = new google.picker.PickerBuilder()
      .setAppId(cfg.appId)
      .setDeveloperKey(cfg.apiKey)
      .setOAuthToken(cfg.accessToken)
      .setTitle("Choose the spreadsheet for the dashboard")
      .addView(view)
      .setCallback((data) => {
        if (data.action === google.picker.Action.PICKED) {
          const doc = data.docs?.[0];
          resolve(doc ? { id: doc.id, name: doc.name } : null);
        } else if (data.action === google.picker.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();
    picker.setVisible(true);
  });
}
