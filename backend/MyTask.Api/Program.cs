using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using MongoDB.Driver;
using MyTask.Api;

var builder = WebApplication.CreateBuilder(args);

var mongoConnection = builder.Configuration["MongoDB:ConnectionString"] ?? "mongodb://localhost:27017";
var mongoDatabaseName = builder.Configuration["MongoDB:Database"] ?? "MyTask";
var jwtKey = builder.Configuration["Jwt:Key"] ?? "MyTask-development-key-that-is-at-least-32-characters";
var jwtIssuer = builder.Configuration["Jwt:Issuer"] ?? "MyTask";
var jwtAudience = builder.Configuration["Jwt:Audience"] ?? "MyTask.Client";

builder.Services.AddSingleton(_ => new MongoClient(mongoConnection));
builder.Services.AddSingleton(sp =>
{
    var client = sp.GetRequiredService<MongoClient>();
    return client.GetDatabase(mongoDatabaseName);
});
builder.Services.AddSignalR();

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.MapInboundClaims = false;
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwtIssuer,
            ValidAudience = jwtAudience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)),
            ClockSkew = TimeSpan.FromMinutes(1)
        };
        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                var accessToken = context.Request.Query["access_token"];
                if (!string.IsNullOrEmpty(accessToken) &&
                    context.HttpContext.Request.Path.StartsWithSegments("/hubs/chat"))
                    context.Token = accessToken;
                return Task.CompletedTask;
            }
        };
    });
builder.Services.AddAuthorization();

builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
    policy.WithOrigins("http://localhost:5173", "http://localhost:3000")
        .AllowAnyHeader().AllowAnyMethod().AllowCredentials()));

var app = builder.Build();
app.UseCors();
app.UseAuthentication();
app.UseAuthorization();

var db = app.Services.GetRequiredService<IMongoDatabase>();
var users = db.GetCollection<User>("users");
var boards = db.GetCollection<Board>("boards");
var lists = db.GetCollection<TaskList>("lists");
var cards = db.GetCollection<TaskCard>("cards");

string UserId(ClaimsPrincipal user) => user.FindFirstValue(ClaimTypes.NameIdentifier) ?? "";

IResult OkData(object data) => Results.Ok(new { success = true, data });
IResult ApiError(int status, string message, string field = "body") =>
    Results.Json(new { success = false, errors = new[] { new { message, field } } }, statusCode: status);

app.MapGet("/", () => "MyTask API").AllowAnonymous();
app.MapGet("/health", () => Results.Ok(new { ok = true })).AllowAnonymous();

var usersApi = app.MapGroup("/api/users");
usersApi.MapPost("/register", async (AuthRequest request) =>
{
    if (string.IsNullOrWhiteSpace(request.Username) || string.IsNullOrWhiteSpace(request.Password))
        return ApiError(400, "Username and password are required");
    if (await users.Find(x => x.Username == request.Username).AnyAsync())
        return ApiError(409, "Username already exists", "username");

    var user = new User
    {
        Username = request.Username.Trim(),
        PasswordHash = BCrypt.Net.BCrypt.EnhancedHashPassword(request.Password)
    };
    await users.InsertOneAsync(user);
    return OkData(new { user.Id, user.Username });
}).AllowAnonymous();

usersApi.MapPost("/login", async (AuthRequest request) =>
{
    var user = await users.Find(x => x.Username == request.Username).FirstOrDefaultAsync();
    if (user is null || !BCrypt.Net.BCrypt.EnhancedVerify(request.Password, user.PasswordHash))
        return ApiError(401, "Invalid credentials", "username or password");

    var claims = new[]
    {
        new Claim(ClaimTypes.NameIdentifier, user.Id),
        new Claim(ClaimTypes.Name, user.Username),
        new Claim(JwtRegisteredClaimNames.Sub, user.Id)
    };
    var signingKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey));
    var token = new JwtSecurityToken(
        issuer: jwtIssuer, audience: jwtAudience, claims: claims,
        expires: DateTime.UtcNow.AddHours(8),
        signingCredentials: new SigningCredentials(signingKey, SecurityAlgorithms.HmacSha256));
    var encoded = new JwtSecurityTokenHandler().WriteToken(token);
    return OkData(new { token = encoded, user = new { user.Id, user.Username } });
}).AllowAnonymous();
usersApi.MapPost("/logout", () => OkData(new { message = "Logged out" })).RequireAuthorization();
usersApi.MapGet("/profile", async (ClaimsPrincipal principal) =>
{
    var uid = UserId(principal);
    var user = await users.Find(x => x.Id == uid).FirstOrDefaultAsync();
    return user is null ? ApiError(404, "User not found", "userId") :
        OkData(new { user.Id, user.Username });
}).RequireAuthorization();

var boardsApi = app.MapGroup("/api/boards").RequireAuthorization();
boardsApi.MapGet("/", async (ClaimsPrincipal principal) =>
{
    var uid = UserId(principal);
    return OkData(await boards.Find(x => x.UserId == uid).SortByDescending(x => x.CreatedAt).ToListAsync());
});
boardsApi.MapGet("/{boardId}", async (ClaimsPrincipal principal, string boardId) =>
{
    var uid = UserId(principal);
    var board = await boards.Find(x => x.Id == boardId && x.UserId == uid).FirstOrDefaultAsync();
    return board is null ? ApiError(404, "Board not found or unauthorized", "boardId") : OkData(board);
});
boardsApi.MapPost("/", async (ClaimsPrincipal principal, BoardRequest request) =>
{
    if (string.IsNullOrWhiteSpace(request.Name)) return ApiError(400, "Board name is required", "name");
    var board = new Board { UserId = UserId(principal), Name = request.Name.Trim(), Description = request.Description ?? "" };
    await boards.InsertOneAsync(board);
    return Results.Created($"/api/boards/{board.Id}", new { success = true, data = board });
});
boardsApi.MapPut("/{boardId}", async (ClaimsPrincipal principal, string boardId, BoardRequest request) =>
{
    if (string.IsNullOrWhiteSpace(request.Name)) return ApiError(400, "Board name is required", "name");
    var uid = UserId(principal);
    var board = await boards.Find(x => x.Id == boardId && x.UserId == uid).FirstOrDefaultAsync();
    if (board is null) return ApiError(404, "Board not found or unauthorized", "boardId");
    board.Name = request.Name.Trim();
    board.Description = request.Description ?? "";
    board.UpdatedAt = DateTime.UtcNow;
    await boards.ReplaceOneAsync(x => x.Id == boardId, board);
    return OkData(board);
});
boardsApi.MapDelete("/{boardId}", async (ClaimsPrincipal principal, string boardId) =>
{
    var uid = UserId(principal);
    var board = await boards.Find(x => x.Id == boardId && x.UserId == uid).FirstOrDefaultAsync();
    if (board is null) return ApiError(404, "Board not found or unauthorized", "boardId");
    var boardLists = await lists.Find(x => x.BoardId == boardId && x.UserId == uid).ToListAsync();
    foreach (var taskList in boardLists)
        await cards.DeleteManyAsync(x => x.ListId == taskList.Id);
    await lists.DeleteManyAsync(x => x.BoardId == boardId && x.UserId == uid);
    await boards.DeleteOneAsync(x => x.Id == boardId);
    return Results.NoContent();
});

var listsApi = app.MapGroup("/api/lists").RequireAuthorization();
listsApi.MapGet("/board/{boardId}", async (ClaimsPrincipal principal, string boardId) =>
{
    var uid = UserId(principal);
    return OkData(await lists.Find(x => x.BoardId == boardId && x.UserId == uid).SortBy(x => x.Order).ToListAsync());
});
listsApi.MapGet("/{listId}", async (ClaimsPrincipal principal, string listId) =>
{
    var uid = UserId(principal);
    var list = await lists.Find(x => x.Id == listId && x.UserId == uid).FirstOrDefaultAsync();
    return list is null ? ApiError(404, "List not found or unauthorized", "listId") : OkData(list);
});
listsApi.MapPost("/", async (ClaimsPrincipal principal, ListRequest request) =>
{
    var uid = UserId(principal);
    if (string.IsNullOrWhiteSpace(request.Name)) return ApiError(400, "List name is required", "name");
    if (!await boards.Find(x => x.Id == request.BoardId && x.UserId == uid).AnyAsync())
        return ApiError(404, "boardId is not found", "boardId");
    var list = new TaskList { UserId = uid, BoardId = request.BoardId, Name = request.Name.Trim(), Description = request.Description ?? "", Order = request.Order };
    await lists.InsertOneAsync(list);
    return Results.Created($"/api/lists/{list.Id}", new { success = true, data = list });
});
listsApi.MapPut("/{listId}", async (ClaimsPrincipal principal, string listId, ListUpdateRequest request) =>
{
    var uid = UserId(principal);
    var list = await lists.Find(x => x.Id == listId && x.UserId == uid).FirstOrDefaultAsync();
    if (list is null) return ApiError(404, "List not found or unauthorized", "listId");
    if (string.IsNullOrWhiteSpace(request.Name)) return ApiError(400, "List name is required", "name");
    list.Name = request.Name.Trim();
    list.Description = request.Description ?? "";
    list.Order = request.Order;
    list.UpdatedAt = DateTime.UtcNow;
    await lists.ReplaceOneAsync(x => x.Id == listId, list);
    return OkData(list);
});
listsApi.MapDelete("/{listId}", async (ClaimsPrincipal principal, string listId) =>
{
    var uid = UserId(principal);
    var list = await lists.Find(x => x.Id == listId && x.UserId == uid).FirstOrDefaultAsync();
    if (list is null) return ApiError(404, "List not found or unauthorized", "listId");
    await cards.DeleteManyAsync(x => x.ListId == listId);
    await lists.DeleteOneAsync(x => x.Id == listId);
    return Results.NoContent();
});

var cardsApi = app.MapGroup("/api/cards").RequireAuthorization();
cardsApi.MapGet("/list/{listId}", async (ClaimsPrincipal principal, string listId) =>
{
    var uid = UserId(principal);
    return OkData(await cards.Find(x => x.ListId == listId && x.UserId == uid).ToListAsync());
});
cardsApi.MapGet("/{cardId}", async (ClaimsPrincipal principal, string cardId) =>
{
    var uid = UserId(principal);
    var card = await cards.Find(x => x.Id == cardId && x.UserId == uid).FirstOrDefaultAsync();
    return card is null ? ApiError(404, "Card not found or unauthorized", "cardId") : OkData(card);
});
cardsApi.MapPost("/", async (ClaimsPrincipal principal, CardRequest request) =>
{
    var uid = UserId(principal);
    if (string.IsNullOrWhiteSpace(request.Title)) return ApiError(400, "Card title is required", "title");
    if (!await lists.Find(x => x.Id == request.ListId && x.UserId == uid).AnyAsync())
        return ApiError(404, "listId is not found", "listId");
    var card = new TaskCard { UserId = uid, ListId = request.ListId, Title = request.Title.Trim(), Description = request.Description ?? "", DueDate = request.DueDate, Priority = request.Priority };
    await cards.InsertOneAsync(card);
    return Results.Created($"/api/cards/{card.Id}", new { success = true, data = card });
});
cardsApi.MapPut("/{cardId}", async (ClaimsPrincipal principal, string cardId, CardRequest request) =>
{
    var uid = UserId(principal);
    var card = await cards.Find(x => x.Id == cardId && x.UserId == uid).FirstOrDefaultAsync();
    if (card is null) return ApiError(404, "Card not found or unauthorized", "cardId");
    if (!await lists.Find(x => x.Id == request.ListId && x.UserId == uid).AnyAsync())
        return ApiError(404, "listId is not found", "listId");
    if (string.IsNullOrWhiteSpace(request.Title)) return ApiError(400, "Card title is required", "title");
    card.ListId = request.ListId;
    card.Title = request.Title.Trim();
    card.Description = request.Description ?? "";
    card.DueDate = request.DueDate;
    card.Priority = request.Priority;
    card.IsCompleted = request.IsCompleted;
    card.UpdatedAt = DateTime.UtcNow;
    await cards.ReplaceOneAsync(x => x.Id == cardId, card);
    return OkData(card);
});
cardsApi.MapDelete("/{cardId}", async (ClaimsPrincipal principal, string cardId) =>
{
    var uid = UserId(principal);
    if (!await cards.Find(x => x.Id == cardId && x.UserId == uid).AnyAsync())
        return ApiError(404, "Card not found or unauthorized", "cardId");
    await cards.DeleteOneAsync(x => x.Id == cardId);
    return Results.NoContent();
});

app.MapHub<ChatHub>("/hubs/chat").RequireAuthorization();
app.Run();
