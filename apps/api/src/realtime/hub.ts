import type { Response } from 'express';

interface SseClient {
  id: string;
  organizationId: string;
  userId: string;
  res: Response;
}

class RealtimeHub {
  private clients = new Map<string, SseClient>();

  addClient(client: SseClient): void {
    this.clients.set(client.id, client);
  }

  removeClient(id: string): void {
    this.clients.delete(id);
  }

  emitToOrg(organizationId: string, event: string, data: unknown): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.clients.values()) {
      if (client.organizationId === organizationId) {
        client.res.write(payload);
      }
    }
  }

  getConnectedCount(): number {
    return this.clients.size;
  }
}

export const realtimeHub = new RealtimeHub();
