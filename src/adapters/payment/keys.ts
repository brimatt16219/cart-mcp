/**
 * Only Stripe test-mode keys are accepted: the Stripe adapter has not been run
 * against live payments. Kept apart from the adapter so that reading the
 * configuration does not load the Stripe SDK.
 */
export const STRIPE_TEST_KEY = /^(sk|rk)_test_[A-Za-z0-9]+$/;
