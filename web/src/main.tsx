import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './fonts.css';
import './styles.css';
import App from './App';
import { initPwa } from './pwa';
import { chatFromHash } from './route';
import { ChatRoute } from './screens/ChatPage';

/** `#/chat/<id>` is one session's chat on its own (a separate browser window); everything else is the dashboard. */
function Root() {
  const [chat, setChat] = useState(() => chatFromHash(location.hash));
  useEffect(() => { const h = () => setChat(chatFromHash(location.hash)); window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h); }, []);
  return chat ? <ChatRoute key={chat} id={chat} /> : <App />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><Root /></React.StrictMode>);
initPwa();
