import { PublicEventPage } from './PublicEventPage';
import { BalisesApp } from '@/balises/BalisesApp';

/**
 * Produit balises Solustop.
 * - /public/<lien> : un entraînement, sans compte (direct puis replay).
 * - le reste : l'espace connecté (entraîneur, admin).
 */
function App() {
  const publicMatch = window.location.pathname.match(/^\/public\/([^/]+)\/?$/);
  if (publicMatch) {
    return <PublicEventPage token={publicMatch[1]} />;
  }

  return <BalisesApp />;
}

export default App;
