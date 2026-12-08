import api from '../lib/api';

export interface ProfileUpdate {
  prenom: string;
  nom: string;
  email: string;
}

/**
 * Updates the signed-in user's own profile.
 *
 * NOTE: adjust PROFILE_ENDPOINT / HTTP verb here if your backend exposes the
 * "update my profile" route under a different path (e.g. `/auth/me`).
 * Nothing else in the page depends on this choice.
 */
const PROFILE_ENDPOINT = (userId: string) => `/users/${userId}`;

export async function updateProfile(userId: string, data: ProfileUpdate): Promise<ProfileUpdate> {
  const response = await api.patch(PROFILE_ENDPOINT(userId), data);
  // Some APIs echo the full user back, others return nothing: fall back to what we sent.
  const echoed = response?.data?.data ?? response?.data ?? {};
  return {
    prenom: typeof echoed.prenom === 'string' ? echoed.prenom : data.prenom,
    nom: typeof echoed.nom === 'string' ? echoed.nom : data.nom,
    email: typeof echoed.email === 'string' ? echoed.email : data.email,
  };
}
