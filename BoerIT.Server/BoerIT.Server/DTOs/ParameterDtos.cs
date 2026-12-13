namespace BoerIT.Server.DTOs;

public record FarmParameterDto(
    string ParameterKey,
    string ParameterValue,
    string? Unit,
    string? Category);

public record UpsertParametersRequest(List<FarmParameterDto> Parameters);

public record LivestockGroupRequest(
    string Species,
    string Category,
    int CurrentCount,
    int? TargetCount,
    decimal? AverageAgeMonths,
    decimal? AverageWeightKg);

public record LivestockGroupResponse(
    Guid Id,
    Guid FarmId,
    string Species,
    string Category,
    int CurrentCount,
    int? TargetCount,
    decimal? AverageAgeMonths,
    decimal? AverageWeightKg,
    DateTime CreatedAt,
    DateTime? UpdatedAt);

/// <summary>One loan as the wizard sends and receives it. PaymentMonth 0 means every month.</summary>
public record LoanDto(
    string Name,
    decimal Balance,
    decimal InterestRatePct,
    int YearsLeft,
    int PaymentMonth);

public record ReplaceLoansRequest(List<LoanDto> Loans);
