import { useState } from "react";
import { LogOut, Images, Trophy, Gamepad2, SlidersHorizontal, Link2 } from "lucide-react";
import { MenuIcon, MoonIcon, SoundOffIcon, SoundOnIcon, SunIcon } from "./HandIcons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePrefs } from "@/lib/prefs";
import { navigate } from "@/lib/router";
import { Logo } from "./Logo";
import { SoundDialog } from "./SoundDialog";
import { HelpDialog } from "./HelpDialog";

function RoundButton({ label, onClick, children }: { label: string; onClick?: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="secondary" size="icon" aria-label={label} onClick={onClick} className="card-float rounded-full bg-card" />}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function TopBar({
  phase,
  onLeave,
  onCopyParty,
  leaveWhat,
}: {
  phase: "start" | "play";
  onLeave: () => void;
  onCopyParty?: () => void;
  /** What leaving throws away, said in the confirm dialog. */
  leaveWhat?: string;
}) {
  const [prefs, setPrefs] = usePrefs();
  const [soundOpen, setSoundOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const dark = prefs.theme === "dark";
  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 sm:p-4">
        {/* During play the logo is only a label: a stray thumb on it must never end a run. */}
        {phase === "play" ? (
          <div>
            <Logo className="hidden sm:block" />
            <Logo compact className="sm:hidden" />
          </div>
        ) : (
          <a href="/" className="pointer-events-auto rounded-full" aria-label="Mowfield home" onClick={(e) => e.preventDefault()}>
            <Logo className="hidden sm:block" />
            <Logo compact className="sm:hidden" />
          </a>
        )}
        <div className="pointer-events-auto flex gap-2">
          <RoundButton label={prefs.muted ? "Turn sound on" : "Turn sound off"} onClick={() => setPrefs({ muted: !prefs.muted })}>
            {prefs.muted ? <SoundOffIcon /> : <SoundOnIcon />}
          </RoundButton>
          <RoundButton label={dark ? "Light theme" : "Dark theme"} onClick={() => setPrefs({ theme: dark ? "light" : "dark" })}>
            {dark ? <SunIcon /> : <MoonIcon />}
          </RoundButton>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="secondary" size="icon" aria-label="Menu" className="card-float rounded-full bg-card" />}>
              <MenuIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem onClick={() => setSoundOpen(true)}>
                <SlidersHorizontal /> Sound and music
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setHelpOpen(true)}>
                <Gamepad2 /> How to play
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate("/gallery")}>
                <Images /> Stripe gallery
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate("/boards")}>
                <Trophy /> Daily boards
              </DropdownMenuItem>
              {phase === "play" && (
                <>
                  <DropdownMenuSeparator />
                  {onCopyParty && (
                    <DropdownMenuItem onClick={onCopyParty}>
                      <Link2 /> Copy party link
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => setLeaveOpen(true)}>
                    <LogOut /> Leave the field
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <SoundDialog open={soundOpen} onOpenChange={setSoundOpen} />
      <HelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent showCloseButton={false} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="display-caps text-2xl">Leave the field?</DialogTitle>
            <DialogDescription>{leaveWhat ?? "Your mower ends here."}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => (setLeaveOpen(false), onLeave())}>
              Leave field
            </Button>
            <DialogClose render={<Button autoFocus />}>Keep mowing</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
