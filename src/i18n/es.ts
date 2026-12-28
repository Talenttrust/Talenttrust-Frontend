/**
 * Spanish (es) message catalog.
 *
 * Typed as `Messages` (the shape of the English catalog) so any missing or
 * extra key is caught by `tsc --noEmit` (`npm run lint`).
 */
import type { Messages } from './en';

const es: Messages = {
  // ── Header ────────────────────────────────────────────────────────────────
  header: {
    logoAriaLabel: 'Inicio de TalentTrust',
    launchApp: 'Abrir app',
    menuOpen: 'Menú',
    menuClose: 'Cerrar',
  },

  // ── EscrowDashboard ───────────────────────────────────────────────────────
  dashboard: {
    createEscrowHeading: 'Crear depósito en garantía',
    newEscrow: 'Nuevo depósito',
    modeLabel: 'Modo',
    modeDemoApi: 'API de demostración',
    modeOnchain: 'En cadena (testnet)',
    titleLabel: 'Título',
    clientAddressLabel: 'Dirección del cliente',
    freelancerAddressLabel: 'Dirección del freelancer',
    addressPlaceholder: 'Dirección de cuenta Stellar (G...)',
    clientAddressDescription:
      '56 caracteres, comenzando con G. El checksum se verifica antes de enviar.',
    freelancerAddressDescription: 'Debe ser una cuenta distinta a la del cliente.',
    clientFreelancerSameError:
      'El cliente y el freelancer deben tener direcciones diferentes.',
    creating: 'Creando...',
    createEscrow: 'Crear depósito',
    shortcutsButton: 'Atajos',
    escrowsHeading: 'Depósitos',
    loading: 'Cargando\u2026',
    showingRange: 'Mostrando {from}\u2013{to} de {total} depósitos',
    noMatchFilters: 'Ningún depósito coincide con estos filtros.',
    clearFilters: 'Limpiar filtros',
    noEscrowsClient: 'Aún no tienes depósitos como cliente.',
    noEscrowsFreelancer: 'Aún no tienes depósitos como freelancer.',
    noEscrowsYet: 'Sin depósitos aún. Crea el primero.',
    seeSystemStatus: 'Ver estado del sistema',
    creatingEscrow: 'Creando depósito\u2026',
    escrowCreated: 'Depósito creado',
    fundingEscrow: 'Financiando depósito #{id}\u2026',
    escrowFunded: 'Depósito #{id} financiado',
    releasingMilestone: 'Liberando hito\u2026',
    milestoneReleased: 'Hito liberado',
    cancellingEscrow: 'Cancelando depósito\u2026',
    escrowCancelled: 'Depósito cancelado',
    resolvingDispute: 'Resolviendo disputa\u2026',
    disputeResolved: 'Disputa resuelta',
    submittingRating: 'Enviando calificación\u2026',
    ratingSubmitted: 'Calificación enviada',
    cancelConfirmTitle: '¿Cancelar depósito #{id}?',
    cancelConfirmDescription:
      'Reembolsar {held} {token} al cliente y cerrar el depósito #{id}. Esta acción no se puede deshacer.',
    cancelConfirmLabel: 'Cancelar depósito',
    cancelConfirmCancel: 'Mantener depósito',
    ratingNew: 'Nuevo promedio: {avg} / 5 con {count}',
    viewReputation: 'Ver reputación',
    ratedThanks: '¡Calificado! Gracias.',
    checkingArbiter: 'Verificando acceso de árbitro',
    awaitingArbiter: 'Esperando decisión del árbitro',
    disputeOpened: 'Disputa abierta',
    actionFailed: 'La acción falló. Por favor, inténtalo de nuevo.',
  },

  // ── EscrowCard ────────────────────────────────────────────────────────────
  card: {
    clientLabel: 'Cliente',
    freelancerLabel: 'Freelancer',
    paysFreelancer: 'paga al freelancer',
    released: 'Liberado {released} / {total} {token}',
    inEscrow: 'En garantía {held} {token}',
    fund: 'Financiar {amount} {token}',
    releaseNext: 'Liberar siguiente',
    dispute: 'Disputar',
    cancel: 'Cancelar',
    resolve5050: 'Resolver 50/50',
    rateFreelancer: 'Calificar freelancer:',
    ratedThanks: '¡Calificado! Gracias.',
    activity: 'Actividad',
    retry: 'Reintentar',
    fundAriaLabel:
      'Financiar {amount} {token} para el depósito #{id} {title}',
    releaseAriaLabel: 'Liberar el siguiente hito del depósito #{id} {title}',
    disputeAriaLabel: 'Disputar el depósito #{id} {title}',
    cancelAriaLabel: 'Cancelar el depósito #{id} {title}',
    resolveAriaLabel: 'Resolver 50/50 el depósito #{id} {title}',
    rateAriaLabel:
      'Calificar al freelancer con {rating} de 5 estrellas para el depósito #{id} {title}',
    retryAriaLabel: 'Reintentar la acción fallida del depósito #{id}',
    copyClientAriaLabel: 'Copiar dirección del cliente',
    copyFreelancerAriaLabel: 'Copiar dirección del freelancer',
    progressAriaLabel: 'Progreso del depósito #{id}',
    progressValueText: '{released} de {total} {token} liberados',
  },

  // ── ReputationLookup ──────────────────────────────────────────────────────
  reputation: {
    freelancerAddressLabel: 'Dirección del freelancer',
    addressPlaceholder: 'Introduce una dirección pública de Stellar (G...)',
    lookingUp: 'Buscando...',
    lookUp: 'Buscar',
    recentLookups: 'Búsquedas recientes',
    resultsRegionLabel: 'Resultados de reputación',
    valueDifferTitle: 'Los valores difieren.',
    valueDifferBody:
      'La API de TalentTrust es un espejo de demostración: sus datos viven en memoria y pueden reiniciarse. El valor registrado en cadena por el contrato de garantía en Stellar es el autoritativo.',
    viewFullProfile: 'Ver perfil completo del freelancer',
    onchainHeading: 'En cadena (verificado)',
    onchainSubtitle: 'Stellar {network} \u00b7 get_reputation',
    retryOnchain: 'Reintentar en cadena',
    retryOnchainAriaLabel: 'Reintentar verificación de reputación en cadena',
    apiHeading: 'API de TalentTrust (demo)',
    apiSubtitle: 'Datos demo en memoria; pueden reiniciarse.',
    retryApi: 'Reintentar API',
    retryApiAriaLabel: 'Reintentar verificación de reputación de la API',
    completedContracts: 'Contratos completados',
    totalRatingPoints: 'Puntos de calificación totales',
    averageRating: 'Calificación promedio',
    averageRatingValue: '{avg} / 5',
    clientReputation: 'Reputación de cliente',
    viewOnStellar: 'Ver en stellar.expert',
    viewOnStellarAriaLabel:
      'Ver cuenta {address} en stellar.expert (abre en una nueva pestaña)',
  },

  // ── API error messages ────────────────────────────────────────────────────
  apiErrors: {
    // FRIENDLY_CODES
    contract_not_found:
      'No se pudo encontrar ese depósito en garantía. Es posible que haya sido eliminado.',
    invalid_status:
      'Esa acción no está permitida mientras el depósito está en su estado actual.',
    over_funded:
      'Ese depósito financiaría el escrow por encima de su presupuesto total.',
    insufficient_funds:
      'No hay suficiente dinero en garantía para esa acción.',
    already_released: 'Ese hito ya ha sido liberado.',
    already_rated:
      'El freelancer ya ha sido calificado para este depósito en garantía.',
    invalid_split:
      'La división de la disputa no es válida. Debe estar entre 0 y 100%.',
    invalid_rating:
      'Las calificaciones deben ser un número entero del 1 al 5.',
    unauthorized: 'No tienes permiso para realizar esa acción.',
    contract_locked:
      'Ese depósito no puede modificarse porque está bloqueado.',
    forbidden: 'No tienes permiso para realizar esa acción.',
    sign_in_required:
      'Tu sesión ha expirado. Por favor, inicia sesión de nuevo con tu billetera.',
    // FRIENDLY_KIND
    network:
      'No pudimos llegar a la API de TalentTrust. Comprueba tu conexión e inténtalo de nuevo.',
    timeout:
      'La API de TalentTrust tardó demasiado en responder. Por favor, inténtalo de nuevo.',
    http: 'La API de TalentTrust devolvió un error. Por favor, inténtalo de nuevo.',
    aborted: 'La solicitud fue cancelada.',
    parse:
      'La API de TalentTrust envió una respuesta que no pudimos leer. Por favor, inténtalo de nuevo.',
    schema:
      'La API devolvió datos en un formato inesperado. Por favor, actualiza o inténtalo más tarde.',
  },

  // ── Language switcher ─────────────────────────────────────────────────────
  langSwitcher: {
    ariaLabel: 'Idioma',
  },
};

export default es;
