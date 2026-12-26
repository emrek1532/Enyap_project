/**
 * Sohbet verisini tutar. Ayrı bileşen olması bilerek: gelen her mesaj/tik yalnız sohbeti kullanan parçaları çizdirir
 * (App içindeyken bütün uygulamayı baştan çizdiriyor, yazarken takılıyordu). App'e yalnız sayılar değişince haber verir.
 */
import React, { useEffect } from 'react';
import { JobChatContext, useJobChatStore } from '../lib/jobChat';
import { useTypingChannel } from '../lib/typing';

export interface ChatCounts { waiting: number; badge: number; /** mesajlar indi mi */ ready: boolean }

export const ChatProvider: React.FC<{
  meId: string; name: string; enabled: boolean; isAdmin: boolean;
  /** Bildirimden gelinen konuşma */
  openId: string | null; onCounts: (c: ChatCounts) => void; children: React.ReactNode;
}> = ({ meId, name, enabled, isAdmin, openId, onCounts, children }) => {
  const chat = useJobChatStore(meId, enabled, isAdmin);
  useTypingChannel(meId, name, enabled);
  useEffect(() => {
    if (!openId) return;
    chat.setFocus(openId);
    chat.load({ quoteId: openId, requestId: openId, purchaseId: openId, src: 'talep' }).catch(() => undefined);
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  const { waiting, badge, ready } = chat;
  useEffect(() => { onCounts({ waiting, badge, ready }); }, [waiting, badge, ready, onCounts]);
  return <JobChatContext.Provider value={chat}>{children}</JobChatContext.Provider>;
};
