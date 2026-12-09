const { hanguiGlobalSetup } = require("hangui/global-setup");

// HANGUI_FIXTURE (this example's own variable): a recorded tree instead of the desktop.
module.exports = () => hanguiGlobalSetup({ fixture: process.env.HANGUI_FIXTURE });
