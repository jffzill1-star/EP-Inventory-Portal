import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {initPwaCacheLifecycle} from './utils/pwaCache';

initPwaCacheLifecycle();

createRoot(document.getElementById('root')!).render(<App />);
