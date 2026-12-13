// Bungee : titres façon affiche de concert. Outfit : texte. Rubik 800 : logo vinyle du verso des cartes.
import '@fontsource/bungee/400.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import '@fontsource/outfit/700.css';
import '@fontsource/outfit/800.css';
import '@fontsource/rubik/800.css';
import './style.css';
import { mountApp } from './ui/app';
import { showSplash } from './ui/splash';

// L'app se monte derrière l'écran de démarrage, qui s'efface une fois les polices chargées.
void showSplash(document.fonts?.ready);
mountApp(document.getElementById('app')!);
