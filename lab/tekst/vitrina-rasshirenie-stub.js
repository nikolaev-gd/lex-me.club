// dev-tools/vitrina-teksta/vitrina-rasshirenie-stub.js — the modules shared.js reads at load and the text of an
// answer does not need (chat-model-picker.js, chat-knobs.js, chat-prompts.js), empty: the showcase draws text only.
window.LexChatModelPicker = window.LexChatModelPicker || {};
window.LexChatKnobs = window.LexChatKnobs || {};
window.LexChatPrompts = window.LexChatPrompts || {};
// The microphone of the chat (dictation.js): shared.js makes its object at load, the text never calls it.
window.LexDictation = window.LexDictation || { create: () => ({}) };
