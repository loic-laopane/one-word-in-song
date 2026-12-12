import '@fontsource/rubik/400.css';
import '@fontsource/rubik/500.css';
import '@fontsource/rubik/700.css';
import '@fontsource/rubik/800.css';
import './style.css';
import { mountApp } from './ui/app';
import { showSplash } from './ui/splash';

// L'app se monte derrière l'écran de démarrage, qui s'efface une fois les polices chargées.
void showSplash(document.fonts?.ready);
mountApp(document.getElementById('app')!);
