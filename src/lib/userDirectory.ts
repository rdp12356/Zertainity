export type DirectoryStatus = "active" | "invited" | "unverified" | "suspended";
export type DirectoryCursor = { id: string; created_at: string };
export const directoryRole = (roles: string[]) => ["owner","admin","manager","editor"].find(role => roles.includes(role)) ?? "user";
export const directoryStatusLabels: Record<DirectoryStatus,string> = { active:"Verified", invited:"Invitation pending", unverified:"Email unverified", suspended:"Suspended" };
export const roleLabel = (role: string) => role === "user" ? "Student" : role.charAt(0).toUpperCase()+role.slice(1);
export const directoryDate = (value: string | null) => value ? new Date(value).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"}) : "Never";
export const directoryCSV = (users: UserWithRoles[]) => users.map(u=>({id:u.id,name:u.display_name,email:u.email,roles:u.roles.length?u.roles.join(";"):"user",status:directoryStatusLabels[u.status],providers:u.providers.join(";"),created_at:u.created_at,last_sign_in_at:u.last_sign_in_at}));


export type UserWithRoles = {
  id: string; email: string; display_name: string; created_at: string;
  last_sign_in_at: string | null; roles: string[]; providers: string[]; status: DirectoryStatus; is_suspended: boolean; auth_banned: boolean; has_profile: boolean; profile_name?: string; bio?: string; phone_number?: string; location?: string;
};

export const mayManageDirectoryUser = (actorId: string | undefined, actorIsOwner:boolean, target: Pick<UserWithRoles,"id"|"roles">) => Boolean(actorId) && target.id !== actorId && !target.roles.includes("owner") && (actorIsOwner || !target.roles.includes("admin"));
