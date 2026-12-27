using Microsoft.EntityFrameworkCore.Migrations;

namespace Kavita.Database.Migrations;

public partial class EpubOrganizationSettings : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "EpubsAsChapters", table: "Library", type: "INTEGER", nullable: false, defaultValue: false);
        migrationBuilder.AddColumn<int>(
            name: "EpubOrganization", table: "Series", type: "INTEGER", nullable: false, defaultValue: 0);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "EpubOrganization", table: "Series");
        migrationBuilder.DropColumn(name: "EpubsAsChapters", table: "Library");
    }
}
