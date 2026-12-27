using Microsoft.EntityFrameworkCore.Migrations;

namespace Kavita.Database.Migrations;

public partial class EpubChapterIdentity : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "EpubContentHash", table: "Chapter", type: "TEXT", nullable: true);
        migrationBuilder.AddColumn<bool>(
            name: "EpubFileMissing", table: "Chapter", type: "INTEGER", nullable: false, defaultValue: false);
        migrationBuilder.AddColumn<string>(
            name: "EpubOrderKey", table: "Chapter", type: "TEXT", nullable: true);
        migrationBuilder.AddColumn<string>(
            name: "EpubSourceNumber", table: "Chapter", type: "TEXT", nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "EpubContentHash", table: "Chapter");
        migrationBuilder.DropColumn(name: "EpubFileMissing", table: "Chapter");
        migrationBuilder.DropColumn(name: "EpubOrderKey", table: "Chapter");
        migrationBuilder.DropColumn(name: "EpubSourceNumber", table: "Chapter");
    }
}
