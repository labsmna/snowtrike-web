// On viuen les dades de la botiga.
//   local    → servidor Node d'aquest ordinador (node server.js), per provar
//   supabase → base de dades a Supabase (la web pot estar en un allotjament estàtic)
// Quan hi hagi el projecte de Supabase de SNOWTRIKE (nou i propi, mai el d'un altre
// client), canvia type a 'supabase' i omple url i key (la clau "publishable", que és pública).
// Mai no hi posis la clau secreta (sb_secret_… / service_role).
window.SNOWTRIKE_BACKEND = { type: 'supabase', url: 'https://dzakrbunxnueoeplqgmt.supabase.co', key: 'sb_publishable_egAWTfSNEpBkpsULUN4-8w_9W9eAWHO' };
