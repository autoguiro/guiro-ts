const { guiroGlobalSetup } = require("@autoguiro/guiro/global-setup");

// GUIRO_FIXTURE (this example's own variable): a recorded tree instead of the desktop.
module.exports = () => guiroGlobalSetup({ fixture: process.env.GUIRO_FIXTURE });
