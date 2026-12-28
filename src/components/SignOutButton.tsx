"use client";

import Button, { type ButtonProps } from "@mui/material/Button";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { signOut } from "@/lib/auth-client";

/** Shared by the desktop top bar and the Household page. */
export function SignOutButton(
  props: Omit<ButtonProps, "onClick" | "disabled" | "children">,
) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  return (
    <Button
      {...props}
      disabled={signingOut}
      onClick={async () => {
        setSigningOut(true);
        await signOut();
        router.push("/sign-in");
        router.refresh();
      }}
    >
      Sign out
    </Button>
  );
}
