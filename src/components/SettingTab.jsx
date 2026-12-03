import { Button } from "@/components/ui/button"
import { ChevronRight, LogOut, Home } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { UserContext, UserDispatchContext } from "../context/UserContext"
import { useNavigate } from "react-router-dom";
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  getShowMedGemmaButton,
  getShowSamButton,
  getAutoTransferSession,
  setShowMedGemmaLocal,
  setShowSamLocal,
} from "../lib/userPreferences"

import {
  Card,
  CardContent,
} from "@/components/ui/card"


function SettingTab() {
  const { userData, supabaseClient } = useContext(UserContext).data;
  const { userDispatch } = useContext(UserDispatchContext);
  const navigate = useNavigate();

  const [showMedGemma, setShowMedGemma] = useState(false);
  const [showSam, setShowSam] = useState(false);
  const [autoTransfer, setAutoTransfer] = useState(false);
  const [saving, setSaving] = useState(false);

  const isAnonymous = userData?.is_anonymous;

  useEffect(() => {
    if (!userData) return;
    setShowMedGemma(getShowMedGemmaButton(userData));
    setShowSam(getShowSamButton(userData));
    setAutoTransfer(getAutoTransferSession(userData));
  }, [
    userData,
    userData?.id,
    userData?.is_anonymous,
    userData?.user_metadata?.show_medgemma_button,
    userData?.user_metadata?.show_sam_button,
    userData?.user_metadata?.auto_transfer_session,
  ]);

  function mergeUserMetadata(patch) {
    return {
      ...userData,
      user_metadata: { ...userData.user_metadata, ...patch },
    };
  }

  async function persistMedGemma(checked) {
    setShowMedGemma(checked);
    if (isAnonymous) {
      setShowMedGemmaLocal(checked);
      return;
    }
    const prev = userData.user_metadata?.show_medgemma_button;
    userDispatch({
      type: 'auth_update',
      payload: { session: { user: mergeUserMetadata({ show_medgemma_button: checked }) } },
    });
    setSaving(true);
    try {
      const { error } = await supabaseClient.auth.updateUser({
        data: { show_medgemma_button: checked },
      });
      if (error) throw error;
    } catch (e) {
      console.error(e);
      userDispatch({
        type: 'auth_update',
        payload: { session: { user: mergeUserMetadata({ show_medgemma_button: prev }) } },
      });
      setShowMedGemma(!checked);
    } finally {
      setSaving(false);
    }
  }

  async function persistSam(checked) {
    setShowSam(checked);
    if (isAnonymous) {
      setShowSamLocal(checked);
      return;
    }
    const prev = userData.user_metadata?.show_sam_button;
    userDispatch({
      type: 'auth_update',
      payload: { session: { user: mergeUserMetadata({ show_sam_button: checked }) } },
    });
    setSaving(true);
    try {
      const { error } = await supabaseClient.auth.updateUser({
        data: { show_sam_button: checked },
      });
      if (error) throw error;
    } catch (e) {
      console.error(e);
      userDispatch({
        type: 'auth_update',
        payload: { session: { user: mergeUserMetadata({ show_sam_button: prev }) } },
      });
      setShowSam(!checked);
    } finally {
      setSaving(false);
    }
  }

  async function persistAutoTransfer(checked) {
    setAutoTransfer(checked);
    const prev = userData.user_metadata?.auto_transfer_session;
    userDispatch({
      type: 'auth_update',
      payload: { session: { user: mergeUserMetadata({ auto_transfer_session: checked }) } },
    });
    setSaving(true);
    try {
      const { error } = await supabaseClient.auth.updateUser({
        data: { auto_transfer_session: checked },
      });
      if (error) throw error;
    } catch (e) {
      console.error(e);
      userDispatch({
        type: 'auth_update',
        payload: { session: { user: mergeUserMetadata({ auto_transfer_session: prev }) } },
      });
      setAutoTransfer(!checked);
    } finally {
      setSaving(false);
    }
  }

  async function logOut() {
    try {
      const { error } = await supabaseClient.auth.signOut({ scope: "global" });
      if (error) throw error;
      const { error: signInError } = await supabaseClient.auth.signInAnonymously();
      if (signInError) throw signInError;
    } catch (error) {
      console.error(error);
    }
  }
  // Get initials from user name for avatar fallback
  const getInitials = (name, email) => {
    if (!name && !email) return "GU";
    const source = name || email;
    return source
      .split(" ")
      .map((part) => part[0])
      .join("")
      .toUpperCase()
      .substring(0, 2)
  }

  if (!userData) return null;

  const displayName = userData.user_metadata?.name || userData.email || "Guest User";
  const displayEmail = isAnonymous ? "Anonymous Session" : userData.email;

  return (
    <Card>
      <CardContent>
        <div className="py-4 flex items-center space-x-4 border-b">
          <Avatar className="h-16 w-16">
            <AvatarFallback className={`text-lg ${isAnonymous ? 'bg-orange-100 text-orange-800' : 'bg-slate-200 text-slate-800'}`}>
              {getInitials(userData.user_metadata?.name, userData.email)}
            </AvatarFallback>
          </Avatar>
          <div className="space-y-1">
            <h3 className="font-medium text-base">{displayName}</h3>
            <p className="text-sm text-muted-foreground">{displayEmail}</p>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <div className={`flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-3 ${isAnonymous ? 'opacity-60' : ''}`}>
            <div className="space-y-0.5">
              <Label htmlFor="pref-autotransfer" className="text-sm font-medium">Auto-transfer share session</Label>
              <p className="text-xs text-muted-foreground">
                If you already have an active share session and open a different study, automatically move the session to the current study (same as Transfer Session).
              </p>
            </div>
            <Switch
              id="pref-autotransfer"
              checked={autoTransfer}
              disabled={saving || isAnonymous}
              onCheckedChange={persistAutoTransfer}
            />
          </div>

          <div className="space-y-1 px-1">
            <div className="flex items-center justify-between gap-3 py-1">
              <Label htmlFor="pref-medgemma" className="text-xs font-normal text-muted-foreground">
                MedGemma AI button
                <span className="ml-1.5 text-[10px] uppercase tracking-wide">Experimental</span>
              </Label>
              <Switch
                id="pref-medgemma"
                size="sm"
                checked={showMedGemma}
                disabled={saving}
                onCheckedChange={persistMedGemma}
              />
            </div>
            <div className="flex items-center justify-between gap-3 py-1">
              <Label htmlFor="pref-sam" className="text-xs font-normal text-muted-foreground">
                SAM button
                <span className="ml-1.5 text-[10px] uppercase tracking-wide">Experimental</span>
              </Label>
              <Switch
                id="pref-sam"
                size="sm"
                checked={showSam}
                disabled={saving}
                onCheckedChange={persistSam}
              />
            </div>
          </div>

          <Separator />

          <Button
            variant="ghost"
            className="w-full justify-start text-left h-auto py-3"
            onClick={() => { navigate("/"); }}
          >
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-3">
                <Home className="h-5 w-5" />
                <span>Navigate Home</span>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            </div>
          </Button>
          {!isAnonymous && (
            <Button
              variant="ghost"
              className="w-full justify-start text-left h-auto py-3 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20"
              onClick={logOut}
            >
              <div className="flex items-center justify-between w-full">
                <div className="flex items-center gap-3">
                  <LogOut className="h-5 w-5" />
                  <span>Log Out</span>
                </div>
                <ChevronRight className="h-4 w-4" />
              </div>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>

  );
}

export default SettingTab;
