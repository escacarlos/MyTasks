using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using System.Security.Claims;

namespace MyTask.Api;

[Authorize]
public sealed class ChatHub : Hub
{
    public async Task SendMessage(string message)
    {
        var text = message?.Trim();
        if (string.IsNullOrEmpty(text)) return;

        var username = Context.User?.Identity?.Name ?? "Unknown";
        await Clients.All.SendAsync("ReceiveMessage", new
        {
            username,
            message = text,
            sentAt = DateTime.UtcNow
        });
    }
}
