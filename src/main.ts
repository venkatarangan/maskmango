import './styles/base.css';
import './styles/app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import './app/install.svelte'; // listens early for the browser's install offer
import { ui } from './app/ui.svelte';

// The header is static HTML (it paints before this script); only the settings button needs wiring.
document.getElementById('settings-btn')?.addEventListener('click', () => (ui.settingsOpen = true));

const target = document.getElementById('app')!;
target.replaceChildren(); // drop the static home shell
mount(App, { target });
