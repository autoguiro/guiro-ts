import { hanguiGlobalSetup } from "hangui/global-setup";

// HANGUI_FIXTURE (this example's own variable): serve a recorded tree instead
// of the desktop, so the sample test runs anywhere, CI included.
export default () => hanguiGlobalSetup({ fixture: process.env.HANGUI_FIXTURE });
