import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
createRoot(document.getElementById("root")!).render(<App />);

const key = import.meta.env.VITE_POSTHOG_KEY;
if (key) {
  void fetch("https://us.i.posthog.com/i/v0/e/", {
    method: "POST",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    body: JSON.stringify({
      api_key: key,
      event: "app_loaded",
      properties: {
        distinct_id: crypto.randomUUID(),
        $process_person_profile: false,
        $geoip_disable: true,
        $ip: null,
      },
    }),
  }).catch(() => {});
}
