import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AnimationWorkspace } from './animation/AnimationWorkspace';
import './styles.css';
import './model-library.css';

const params = new URLSearchParams(window.location.search);
const animationRoute = params.get('workspace') === 'animation' || window.location.hash === '#animation';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Root element missing');
createRoot(rootEl).render(<React.StrictMode>{animationRoute ? <AnimationWorkspace /> : <App />}</React.StrictMode>);
