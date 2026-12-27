using Microsoft.EntityFrameworkCore.Migrations;

namespace Kavita.Database.Migrations;

public partial class EpubPassageKey : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "EpubPassageKey", table: "AppUserProgresses", type: "TEXT", nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "EpubPassageKey", table: "AppUserProgresses");
    }
}
