export interface AuthUser {
  id: string;
  email: string;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  defaultRestSeconds: number;
  bodyweightKg: number | null;
  trainingGoal: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProfileUpdateInput {
  displayName: string;
  defaultRestSeconds: number;
  bodyweightKg: number | null;
  trainingGoal: string;
}

export interface AuthSessionState {
  configured: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  profile: UserProfile | null;
}
