import { guiroGlobalSetup } from "@autoguiro/guiro/global-setup";

// GUIRO_FIXTURE (this example's own variable): serve a recorded tree instead
// of the desktop, so the sample test runs anywhere, CI included.
export default () => guiroGlobalSetup({ fixture: process.env.GUIRO_FIXTURE });
