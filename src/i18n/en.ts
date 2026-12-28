/**
 * English (source) message catalog.
 *
 * All other locale catalogs are typed as `typeof en` so a missing or
 * mistyped key is a TypeScript compile error caught by `npm run lint`.
 */
const en = {
  // ── Header ────────────────────────────────────────────────────────────────
  header: {
    logoAriaLabel: 'TalentTrust home',
    launchApp: 'Launch app',
    menuOpen: 'Menu',
    menuClose: 'Close',
  },

  // ── EscrowDashboard ───────────────────────────────────────────────────────
  dashboard: {
    createEscrowHeading: 'Create escrow',
    newEscrow: 'New escrow',
    modeLabel: 'Mode',
    modeDemoApi: 'Demo API',
    modeOnchain: 'On-chain (testnet)',
    titleLabel: 'Title',
    clientAddressLabel: 'Client address',
    freelancerAddressLabel: 'Freelancer address',
    addressPlaceholder: 'G... Stellar account address',
    clientAddressDescription:
      '56 characters, starting with G. Checksum is verified before submitting.',
    freelancerAddressDescription: 'Must be a different account from the client.',
    clientFreelancerSameError: 'Client and freelancer must be different addresses.',
    creating: 'Creating...',
    createEscrow: 'Create escrow',
    shortcutsButton: 'Shortcuts',
    escrowsHeading: 'Escrows',
    loading: 'Loading\u2026',
    showingRange: 'Showing {from}\u2013{to} of {total} escrows',
    noMatchFilters: 'No escrows match these filters.',
    clearFilters: 'Clear filters',
    noEscrowsClient: 'You have no escrows as client yet.',
    noEscrowsFreelancer: 'You have no escrows as freelancer yet.',
    noEscrowsYet: 'No escrows yet. Create the first one.',
    seeSystemStatus: 'See system status',
    creatingEscrow: 'Creating escrow\u2026',
    escrowCreated: 'Escrow created',
    fundingEscrow: 'Funding escrow #{id}\u2026',
    escrowFunded: 'Escrow #{id} funded',
    releasingMilestone: 'Releasing milestone\u2026',
    milestoneReleased: 'Milestone released',
    cancellingEscrow: 'Cancelling escrow\u2026',
    escrowCancelled: 'Escrow cancelled',
    resolvingDispute: 'Resolving dispute\u2026',
    disputeResolved: 'Dispute resolved',
    submittingRating: 'Submitting rating\u2026',
    ratingSubmitted: 'Rating submitted',
    cancelConfirmTitle: 'Cancel escrow #{id}?',
    cancelConfirmDescription:
      'Refund {held} {token} to the client and close escrow #{id}. This cannot be undone.',
    cancelConfirmLabel: 'Cancel escrow',
    cancelConfirmCancel: 'Keep escrow',
    ratingNew: 'New average: {avg} / 5 across {count}',
    viewReputation: 'View reputation',
    ratedThanks: 'Rated. Thanks!',
    checkingArbiter: 'Checking arbiter access',
    awaitingArbiter: 'Awaiting arbiter decision',
    disputeOpened: 'Dispute opened',
    actionFailed: 'Action failed. Please retry.',
  },

  // ── EscrowCard ────────────────────────────────────────────────────────────
  card: {
    clientLabel: 'Client',
    freelancerLabel: 'Freelancer',
    paysFreelancer: 'pays freelancer',
    released: 'Released {released} / {total} {token}',
    inEscrow: 'In escrow {held} {token}',
    fund: 'Fund {amount} {token}',
    releaseNext: 'Release next',
    dispute: 'Dispute',
    cancel: 'Cancel',
    resolve5050: 'Resolve 50/50',
    rateFreelancer: 'Rate freelancer:',
    ratedThanks: 'Rated. Thanks!',
    activity: 'Activity',
    retry: 'Retry',
    fundAriaLabel: 'Fund {amount} {token} for escrow #{id} {title}',
    releaseAriaLabel: 'Release next milestone for escrow #{id} {title}',
    disputeAriaLabel: 'Dispute escrow #{id} {title}',
    cancelAriaLabel: 'Cancel escrow #{id} {title}',
    resolveAriaLabel: 'Resolve 50/50 for escrow #{id} {title}',
    rateAriaLabel: 'Rate freelancer {rating} out of 5 stars for escrow #{id} {title}',
    retryAriaLabel: 'Retry failed action for escrow #{id}',
    copyClientAriaLabel: 'Copy client address',
    copyFreelancerAriaLabel: 'Copy freelancer address',
    progressAriaLabel: 'Escrow #{id} progress',
    progressValueText: '{released} of {total} {token} released',
  },

  // ── ReputationLookup ──────────────────────────────────────────────────────
  reputation: {
    freelancerAddressLabel: 'Freelancer address',
    addressPlaceholder: 'Enter a Stellar public address (G...)',
    lookingUp: 'Looking up...',
    lookUp: 'Look up',
    recentLookups: 'Recent lookups',
    resultsRegionLabel: 'Reputation results',
    valueDifferTitle: 'The values differ.',
    valueDifferBody:
      'The TalentTrust API is a demo mirror \u2014 its data lives in memory and can reset. The on-chain value recorded by the escrow contract on Stellar is authoritative.',
    viewFullProfile: 'View full freelancer profile',
    onchainHeading: 'On-chain (verified)',
    onchainSubtitle: 'Stellar {network} \u00b7 get_reputation',
    retryOnchain: 'Retry on-chain',
    retryOnchainAriaLabel: 'Retry on-chain reputation check',
    apiHeading: 'TalentTrust API (demo)',
    apiSubtitle: 'In-memory demo data; may reset.',
    retryApi: 'Retry API',
    retryApiAriaLabel: 'Retry API reputation check',
    completedContracts: 'Completed contracts',
    totalRatingPoints: 'Total rating points',
    averageRating: 'Average rating',
    averageRatingValue: '{avg} / 5',
    clientReputation: 'Client reputation',
    viewOnStellar: 'View on stellar.expert',
    viewOnStellarAriaLabel: 'View account {address} on stellar.expert (opens in a new tab)',
  },

  // ── API error messages ────────────────────────────────────────────────────
  apiErrors: {
    // FRIENDLY_CODES
    contract_not_found: 'That escrow could not be found. It may have been removed.',
    invalid_status:
      'That action is not allowed while the escrow is in its current state.',
    over_funded:
      'That deposit would fund the escrow more than its total budget.',
    insufficient_funds: 'There is not enough money in escrow for that action.',
    already_released: 'That milestone has already been released.',
    already_rated: 'The freelancer has already been rated for this escrow.',
    invalid_split:
      'The dispute split is invalid. It must be between 0 and 100%.',
    invalid_rating: 'Ratings must be a whole number from 1 to 5.',
    unauthorized: 'You are not allowed to perform that action.',
    contract_locked:
      'That escrow cannot be modified because it is locked.',
    forbidden: 'You are not allowed to perform that action.',
    sign_in_required:
      'Your session has expired. Please sign in again with your wallet.',
    // FRIENDLY_KIND
    network:
      'We could not reach the TalentTrust API. Check your connection and try again.',
    timeout: 'The TalentTrust API took too long to respond. Please try again.',
    http: 'The TalentTrust API returned an error. Please try again.',
    aborted: 'The request was cancelled.',
    parse:
      'The TalentTrust API sent a response we could not read. Please try again.',
    schema:
      'The API returned data in an unexpected shape. Please refresh or try again later.',
  },

  // ── Language switcher ─────────────────────────────────────────────────────
  langSwitcher: {
    ariaLabel: 'Language',
  },
} as const;

export default en;
export type Messages = typeof en;
