/** A chat run just started in this tab: the bridge status is asked at once (see useChatStatus), not at its next poll. */
export const CHAT_STARTED = 'av-chat-started';
export const chatStarted = () => window.dispatchEvent(new Event(CHAT_STARTED));
