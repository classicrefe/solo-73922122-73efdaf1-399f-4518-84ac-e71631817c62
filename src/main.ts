import './style.css';
import { createApp } from './ui/app';

const appEl = document.querySelector<HTMLDivElement>('#app');
if (!appEl) throw new Error('找不到 #app 挂载节点');
createApp(appEl);
